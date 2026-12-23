// Read-only admin answers. Routes start with `manage`, never `admin`: the Functions host reserves that prefix.
// Only counts and account facts leave storage: items are read with `select`, so no row content is loaded.
import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import {
  MAX_ADMIN_ACCOUNTS,
  type AdminAccess,
  type AdminAccount,
  type AdminAccountDetail,
  type AdminAccountList,
  type SyncTable,
} from '../../../src/domain/api';
import { requireAdmin } from '../lib/admin';
import { requireAccount } from '../lib/auth';
import { withDeps } from '../lib/deps';
import { fail, json } from '../lib/http';
import { COUNTER_ROW } from '../lib/items';
import type { Deps, Entity } from '../lib/ports';

const ACCOUNT_PARTITION = 'account';
const SESSION_PARTITION = 'session';
const PAGE_ROWS = 1000;
const MAX_SESSION_PAGES = 20;
const COUNTER_BATCH = 20;
const MAX_ID_CHARS = 100;
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const TABLES: readonly SyncTable[] = ['learners', 'words', 'reviews', 'stories'];

function validDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : value;
}

function toAccount(entity: Entity, items: number, sessions: number): AdminAccount | undefined {
  if (typeof entity.email !== 'string') return undefined;
  return {
    accountId: entity.row,
    email: entity.email,
    joinedAt: validDate(entity.createdAt),
    lastActiveOn: typeof entity.lastActiveOn === 'string' && DAY_TEXT.test(entity.lastActiveOn) ? entity.lastActiveOn : null,
    items,
    sessions,
    deleting: entity.deleting === true,
  };
}

/** Pages of a partition, following `next` even when a page is short or empty, until `maxPages` or the end. */
async function* pages(deps: Deps, table: 'accounts' | 'sessions' | 'items', partition: string, select: readonly string[] | undefined, maxPages: number): AsyncGenerator<{ entities: Entity[]; more: boolean }> {
  let next: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await deps.store.query(table, partition, { limit: PAGE_ROWS, ...(next !== undefined ? { next } : {}), ...(select ? { select } : {}) });
    next = result.next;
    yield { entities: result.entities, more: next !== undefined };
    if (next === undefined) return;
  }
}

export async function access(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const signedIn = await requireAccount(deps, request);
  if (!signedIn.ok) return signedIn.response;
  const body: AdminAccess = { admin: deps.adminEmails?.has(signedIn.value.account.email.toLowerCase()) === true };
  return json(200, body);
}

export async function accounts(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const guarded = await requireAdmin(deps, request);
  if (!guarded.ok) return guarded.response;

  const rows: Entity[] = [];
  let truncated = false;
  scan: for await (const page of pages(deps, 'accounts', ACCOUNT_PARTITION, undefined, Number.MAX_SAFE_INTEGER)) {
    for (const entity of page.entities) {
      if (typeof entity.email !== 'string') continue;
      if (rows.length >= MAX_ADMIN_ACCOUNTS) {
        truncated = true;
        break scan;
      }
      rows.push(entity);
    }
  }

  const nowMs = deps.now().getTime();
  const sessions = new Map<string, number>();
  let pageCount = 0;
  for await (const page of pages(deps, 'sessions', SESSION_PARTITION, ['accountId', 'endsAt'], MAX_SESSION_PAGES)) {
    pageCount += 1;
    for (const session of page.entities) {
      if (typeof session.accountId !== 'string' || typeof session.endsAt !== 'number' || session.endsAt <= nowMs) continue;
      sessions.set(session.accountId, (sessions.get(session.accountId) ?? 0) + 1);
    }
    if (pageCount >= MAX_SESSION_PAGES && page.more) truncated = true;
  }

  const items = new Map<string, number>();
  for (let start = 0; start < rows.length; start += COUNTER_BATCH) {
    await Promise.all(rows.slice(start, start + COUNTER_BATCH).map(async (row) => {
      const counter = await deps.store.get('items', row.row, COUNTER_ROW);
      items.set(row.row, typeof counter?.live === 'number' ? counter.live : 0);
    }));
  }

  const list: AdminAccount[] = [];
  for (const row of rows) {
    const account = toAccount(row, items.get(row.row) ?? 0, sessions.get(row.row) ?? 0);
    if (account) list.push(account);
  }
  const body: AdminAccountList = { accounts: list, generatedAt: deps.now().toISOString(), truncated };
  return json(200, body);
}

export async function account(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const guarded = await requireAdmin(deps, request);
  if (!guarded.ok) return guarded.response;

  const id = request.query.get('id');
  if (id === null || id.trim() === '' || id.length > MAX_ID_CHARS) return fail(400, 'bad-request');
  const row = await deps.store.get('accounts', ACCOUNT_PARTITION, id);
  if (!row || typeof row.email !== 'string') return fail(404, 'not-found');

  const counts: Record<SyncTable, number> = { learners: 0, words: 0, reviews: 0, stories: 0 };
  let newest = -Infinity;
  for await (const page of pages(deps, 'items', id, ['deleted', 'changedAt'], Number.MAX_SAFE_INTEGER)) {
    for (const entity of page.entities) {
      if (entity.row === COUNTER_ROW) continue;
      if (typeof entity.changedAt === 'string') {
        const time = Date.parse(entity.changedAt);
        if (!Number.isNaN(time) && time > newest) newest = time;
      }
      if (entity.deleted === true) continue;
      const table = TABLES.find((name) => entity.row.startsWith(`${name}:`));
      if (table) counts[table] += 1;
    }
  }

  const nowMs = deps.now().getTime();
  let sessions = 0;
  for await (const page of pages(deps, 'sessions', SESSION_PARTITION, ['accountId', 'endsAt'], MAX_SESSION_PAGES)) {
    for (const session of page.entities) {
      if (session.accountId === id && typeof session.endsAt === 'number' && session.endsAt > nowMs) sessions += 1;
    }
  }

  const total = counts.learners + counts.words + counts.reviews + counts.stories;
  const base = toAccount(row, total, sessions);
  if (!base) return fail(404, 'not-found');
  const body: AdminAccountDetail = { ...base, counts, lastChangeAt: Number.isFinite(newest) ? new Date(newest).toISOString() : null, generatedAt: deps.now().toISOString() };
  return json(200, body);
}

app.http('manageAccess', { methods: ['GET'], authLevel: 'anonymous', route: 'manage/access', handler: withDeps(access) });
app.http('manageAccounts', { methods: ['GET'], authLevel: 'anonymous', route: 'manage/accounts', handler: withDeps(accounts) });
app.http('manageAccount', { methods: ['GET'], authLevel: 'anonymous', route: 'manage/account', handler: withDeps(account) });
