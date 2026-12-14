// An account's synced rows. Nothing here logs row contents or looks inside a row beyond its `id`.
//
// Row layout (table `items`, partition = account id):
//   <table>:<id>  { changedAt, deleted, seq, n?, d0..d(n-1)? }   the row JSON split over string properties of CHUNK_CHARS at most
//   !seq          { last, live }                                  the last sequence number and the count of live rows
// A push writes its rows and the counter in one transaction guarded by the counter's etag, so a reader that sees
// sequence N has every row up to N. The counter has no `seq` property, so a pull by sequence never returns it.
import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import type { PullPage, PushResult, SyncChange, SyncTable } from '../../../src/domain/api';
import { requireAccount, type SignedIn } from './auth';
import { accountHeader, fail } from './http';
import { ConflictError, type Deps, type Entity, type WriteOp } from './ports';

export const COUNTER_ROW = '!seq';
export const CHUNK_CHARS = 32_000;
export const MAX_ROW_CHARS = 400_000;
export const MAX_LIVE_ROWS = 60_000;
export const MAX_ID_LENGTH = 200;
export const MAX_PAGE_ROWS = 500;
export const MAX_PAGE_BYTES = 2_000_000;
export const MAX_PUSH_ATTEMPTS = 5;
/** Azure refuses a batch over 4 MiB: stay well under it. */
export const MAX_TRANSACTION_BYTES = 3_000_000;
/** Rows asked of the store at a time, so a page can overshoot MAX_PAGE_BYTES by only a few rows. */
const STORE_PAGE_ROWS = 10;
const MAX_STORE_PAGE_ROWS = 100;
const TRANSACTION_ROWS = 99;
const DELETE_BATCH = 100;
const MAX_CURSOR_TOKEN = 4000;

const TABLES: ReadonlySet<string> = new Set<SyncTable>(['learners', 'words', 'reviews', 'stories']);
const ISO_TIME = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** Control characters never belong in an id. */
const FORBIDDEN_ID = /\p{Cc}/u;
/** The store keeps the key percent-encoded: Azurite took 498 characters and refused 546. */
const MAX_ENCODED_KEY = 500;

type Rejection = PushResult['rejected'][number];

/** The account was deleted (or is being deleted) while a push was running. */
export class AccountGoneError extends Error {
  constructor() {
    super('The account is gone');
    this.name = 'AccountGoneError';
  }
}

/** The `next` of a pull holds a token the store does not understand. */
export class BadCursorError extends Error {
  constructor() {
    super('The cursor is not valid');
    this.name = 'BadCursorError';
  }
}

export class SyncBusyError extends Error {
  constructor() {
    super('The account is busy');
    this.name = 'SyncBusyError';
  }
}

/** The signed-in account whose id equals the x-shoresh-account header, or the 401 signed-out answer. The partition always comes from the session. */
export async function requireOwnAccount(
  deps: Deps,
  request: HttpRequest,
  options: { allowDeleting?: boolean } = {},
): Promise<{ ok: true; value: SignedIn } | { ok: false; response: HttpResponseInit }> {
  const signedIn = await requireAccount(deps, request, options);
  if (!signedIn.ok) return signedIn;
  if (accountHeader(request) !== signedIn.value.account.accountId) return { ok: false, response: fail(401, 'signed-out') };
  return signedIn;
}

interface Prepared { table: SyncTable; id: string; key: string; changedMs: number; sentMs: number; deleted: boolean; json: string; bytes: number }

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** False for a key the store cannot hold: not encodable (a lone surrogate) or too long once encoded. */
function storable(key: string): boolean {
  try {
    return encodeURIComponent(key).length <= MAX_ENCODED_KEY;
  } catch {
    return false;
  }
}

/** Rejects dates that only parse because JavaScript rolls them over, such as 2026-02-31. */
function sameSecond(text: string, parsed: number): boolean {
  const iso = new Date(parsed).toISOString();
  return iso.slice(0, iso.indexOf('T') + 9) === text.slice(0, text.indexOf('T') + 9);
}

/** Checks one pushed change: the prepared row or the reason to reject it. */
function prepare(change: unknown, nowMs: number): { ok: true; value: Prepared } | { ok: false; rejection: Rejection } {
  const record = typeof change === 'object' && change !== null && !Array.isArray(change) ? (change as Record<string, unknown>) : {};
  const named = {
    table: (typeof record.table === 'string' ? record.table : '') as SyncTable,
    id: typeof record.id === 'string' ? record.id : '',
  };
  const invalid = { ok: false as const, rejection: { ...named, reason: 'invalid' as const } };
  const { table, id } = named;
  if (!TABLES.has(table)) return invalid;
  if (id.length === 0 || id.length > MAX_ID_LENGTH || FORBIDDEN_ID.test(id) || !storable(`${table}:${id}`)) return invalid;
  if (typeof record.changedAt !== 'string' || !ISO_TIME.test(record.changedAt)) return invalid;
  const parsed = Date.parse(record.changedAt);
  if (!Number.isFinite(parsed) || !sameSecond(record.changedAt, parsed)) return invalid;
  const row = record.row;
  const deleted = row === null;
  if (!deleted) {
    if (typeof row !== 'object' || row === undefined || Array.isArray(row)) return invalid;
    if ((row as Record<string, unknown>).id !== id) return invalid;
  }
  const json = deleted ? '' : JSON.stringify(row);
  if (json.length > MAX_ROW_CHARS) return { ok: false, rejection: { ...named, reason: 'too-large' } };
  // A time in the future is stored as the server's time.
  return { ok: true, value: { table, id, key: `${table}:${id}`, changedMs: Math.min(parsed, nowMs), sentMs: parsed, deleted, json, bytes: Buffer.byteLength(json, 'utf8') + 600 } };
}

/** Pieces of at most CHUNK_CHARS; a piece never ends in the first half of a surrogate pair. */
function splitJson(json: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  while (start < json.length) {
    let end = Math.min(start + CHUNK_CHARS, json.length);
    const last = json.charCodeAt(end - 1);
    if (end < json.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    pieces.push(json.slice(start, end));
    start = end;
  }
  return pieces;
}

function toEntity(accountId: string, row: Prepared, seq: number): Entity {
  const entity: Entity = { partition: accountId, row: row.key, changedAt: new Date(row.changedMs).toISOString(), deleted: row.deleted, seq };
  if (!row.deleted) {
    const chunks = splitJson(row.json);
    entity.n = chunks.length;
    chunks.forEach((chunk, index) => { entity[`d${index}`] = chunk; });
  }
  return entity;
}

/** Writes one group of rows (at most TRANSACTION_ROWS) with the counter. Reads again and retries when another push got in first. */
async function commit(deps: Deps, accountId: string, group: Prepared[]): Promise<{ seq: number; rejected: Rejection[]; wrote: boolean }> {
  for (let attempt = 0; attempt < MAX_PUSH_ATTEMPTS; attempt += 1) {
    const counter = await deps.store.get('items', accountId, COUNTER_ROW);
    const startSeq = count(counter?.last);
    let last = startSeq;
    let live = count(counter?.live);
    const stored = await Promise.all(group.map((row) => deps.store.get('items', accountId, row.key)));
    const ops: WriteOp[] = [];
    const rejected: Rejection[] = [];
    group.forEach((row, index) => {
      const current = stored[index];
      const wasLive = current !== undefined && current.deleted !== true;
      if (current !== undefined && typeof current.changedAt === 'string' && Date.parse(current.changedAt) >= row.changedMs) return;
      if (!row.deleted && !wasLive) {
        if (live >= MAX_LIVE_ROWS) {
          rejected.push({ table: row.table, id: row.id, reason: 'quota' });
          return;
        }
        live += 1;
      } else if (row.deleted && wasLive) {
        live -= 1;
      }
      last += 1;
      ops.push({ kind: 'upsert', entity: toEntity(accountId, row, last) });
    });
    if (ops.length === 0) return { seq: startSeq, rejected, wrote: false };
    const counterEntity: Entity = { partition: accountId, row: COUNTER_ROW, last, live };
    if (counter) {
      if (counter.etag !== undefined) counterEntity.etag = counter.etag;
      ops.push({ kind: 'replace', entity: counterEntity });
    } else {
      ops.push({ kind: 'insert', entity: counterEntity });
    }
    try {
      await deps.store.transact('items', ops);
      return { seq: last, rejected, wrote: true };
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new SyncBusyError();
}

/** When the account row is missing or marked deleting, removes whatever this push left behind and throws AccountGoneError. */
async function dropIfGone(deps: Deps, accountId: string): Promise<void> {
  const account = await deps.store.get('accounts', 'account', accountId);
  if (account && account.deleting !== true) return;
  await deleteAllItems(deps, accountId, () => false);
  throw new AccountGoneError();
}

/** Stores pushed changes for the account. Throws SyncBusyError when concurrent pushes keep winning. */
export async function pushChanges(deps: Deps, accountId: string, changes: unknown[]): Promise<PushResult> {
  const nowMs = deps.now().getTime();
  const rejected: Rejection[] = [];
  const newest = new Map<string, Prepared>();
  for (const change of changes) {
    const prepared = prepare(change, nowMs);
    if (!prepared.ok) {
      rejected.push(prepared.rejection);
      continue;
    }
    const earlier = newest.get(prepared.value.key);
    if (!earlier || prepared.value.sentMs >= earlier.sentMs) newest.set(prepared.value.key, prepared.value);
  }
  const groups: Prepared[][] = [];
  let group: Prepared[] = [];
  let bytes = 0;
  for (const row of newest.values()) {
    if (group.length > 0 && (group.length >= TRANSACTION_ROWS || bytes + row.bytes > MAX_TRANSACTION_BYTES)) {
      groups.push(group);
      group = [];
      bytes = 0;
    }
    group.push(row);
    bytes += row.bytes;
  }
  if (group.length > 0) groups.push(group);

  let seq: number | undefined;
  let wrote = false;
  try {
    for (const part of groups) {
      const done = await commit(deps, accountId, part);
      seq = done.seq;
      wrote ||= done.wrote;
      rejected.push(...done.rejected);
    }
  } finally {
    // A deletion that ran meanwhile may have missed rows committed after its last pass, also when a later group failed.
    if (wrote) await dropIfGone(deps, accountId);
  }
  if (seq === undefined) seq = count((await deps.store.get('items', accountId, COUNTER_ROW))?.last);
  return { seq, rejected };
}

interface Cursor { since: number; seq: number; token: string }

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify({ s: cursor.since, q: cursor.seq, t: cursor.token }), 'utf8').toString('base64url');
}

export function decodeCursor(text: string): Cursor | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    if (typeof value !== 'object' || value === null) return undefined;
    const { s, q, t } = value as Record<string, unknown>;
    if (typeof s !== 'number' || !Number.isSafeInteger(s) || s < 0) return undefined;
    if (typeof q !== 'number' || !Number.isSafeInteger(q) || q < 0) return undefined;
    if (typeof t !== 'string' || t.length > MAX_CURSOR_TOKEN) return undefined;
    return { since: s, seq: q, token: t };
  } catch {
    return undefined;
  }
}

function isBadToken(error: unknown): boolean {
  if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) return true;
  return typeof error === 'object' && error !== null && (error as { statusCode?: unknown }).statusCode === 400;
}

function toChange(entity: Entity): { change: SyncChange; size: number } | undefined {
  const colon = entity.row.indexOf(':');
  if (colon < 0 || typeof entity.changedAt !== 'string') return undefined;
  const table = entity.row.slice(0, colon);
  if (!TABLES.has(table)) return undefined;
  const base = { table: table as SyncTable, id: entity.row.slice(colon + 1), changedAt: entity.changedAt };
  if (entity.deleted === true) return { change: { ...base, row: null }, size: 200 };
  const chunks = count(entity.n);
  let json = '';
  for (let index = 0; index < chunks; index += 1) {
    const part = entity[`d${index}`];
    if (typeof part !== 'string') return undefined;
    json += part;
  }
  try {
    return { change: { ...base, row: JSON.parse(json) as unknown }, size: Buffer.byteLength(json, 'utf8') + 200 };
  } catch {
    return undefined;
  }
}

/**
 * Rows with `seq` above `since`, at most MAX_PAGE_ROWS and about MAX_PAGE_BYTES. `seq` is the counter read before the first page
 * and travels inside `next`, so a client that saves it after the last page misses nothing written meanwhile.
 */
export async function pullChanges(deps: Deps, accountId: string, since: number, cursor?: Cursor): Promise<PullPage> {
  const seq = cursor ? cursor.seq : count((await deps.store.get('items', accountId, COUNTER_ROW))?.last);
  const above = cursor ? cursor.since : since;
  let token: string | undefined = cursor?.token;
  const changes: SyncChange[] = [];
  let bytes = 0;
  let clientToken = cursor !== undefined;
  for (;;) {
    // 10 rows at first; then as many as the bytes left allow by the average row so far, at most 100.
    const average = changes.length > 0 ? bytes / changes.length : 0;
    const wanted = changes.length === 0 ? STORE_PAGE_ROWS : Math.min(MAX_STORE_PAGE_ROWS, Math.floor((MAX_PAGE_BYTES - bytes) / Math.max(average, 1)));
    let page;
    try {
      page = await deps.store.query('items', accountId, {
        seqAbove: above,
        limit: Math.max(1, Math.min(wanted, MAX_PAGE_ROWS - changes.length)),
        ...(token !== undefined ? { next: token } : {}),
      });
    } catch (error) {
      // Only the client's own token can be garbage: the store's tokens come back as they were given.
      if (clientToken && isBadToken(error)) throw new BadCursorError();
      throw error;
    }
    clientToken = false;
    for (const entity of page.entities) {
      const found = toChange(entity);
      if (!found) continue;
      changes.push(found.change);
      bytes += found.size;
    }
    token = page.next;
    // Follow `next` whatever the page length: a short or empty page can still have more behind it.
    if (token === undefined) return { changes, seq };
    if (changes.length >= MAX_PAGE_ROWS || bytes >= MAX_PAGE_BYTES) return { changes, seq, next: encodeCursor({ since: above, seq, token }) };
  }
}

async function removeRows(deps: Deps, accountId: string, rows: string[]): Promise<void> {
  for (let start = 0; start < rows.length; start += DELETE_BATCH) {
    const batch = rows.slice(start, start + DELETE_BATCH);
    // A batch delete carries no etag and fails as a whole when one row is already gone: then delete the rows one by one.
    try {
      await deps.store.transact('items', batch.map((row) => ({ kind: 'delete' as const, entity: { partition: accountId, row } })));
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      for (const row of batch) await deps.store.write('items', { kind: 'delete', entity: { partition: accountId, row } });
    }
  }
}

/** Deletes every row of the account. Returns false when `shouldStop` said to pause; calling again continues. */
export async function deleteAllItems(deps: Deps, accountId: string, shouldStop: () => boolean): Promise<boolean> {
  for (;;) {
    let next: string | undefined;
    let found = 0;
    do {
      if (shouldStop()) return false;
      const page = await deps.store.query('items', accountId, { limit: DELETE_BATCH, ...(next !== undefined ? { next } : {}) });
      found += page.entities.length;
      await removeRows(deps, accountId, page.entities.map((entity) => entity.row));
      next = page.next;
    } while (next !== undefined);
    // A pass that finds nothing proves the partition is empty. Rows a push commits after that are removed by the push itself (see dropIfGone).
    if (found === 0) return true;
  }
}
