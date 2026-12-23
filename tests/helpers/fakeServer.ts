/// <reference types="node" />
// A whole Shoresh server in memory for tests: the real exported Function handlers behind the real
// API client's `fetch`, with the memory store, a mailer that records the codes, a fake clock and a
// fake Pealim. Each simulated device has its own cookie jar and its own IndexedDB. Nothing here
// touches the network; the only `fetch` is the one the handlers and the client are given.

import { HttpRequest, type HttpResponseInit } from '@azure/functions';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import { deleteAccount } from '../../api/src/functions/account';
import { access, account, accounts } from '../../api/src/functions/manage';
import { me, requestCode, signOut, verifyCode } from '../../api/src/functions/auth';
import { lookup } from '../../api/src/functions/pealim';
import { sync } from '../../api/src/functions/sync';
import { COUNTER_ROW, decodeCursor, pullChanges } from '../../api/src/lib/items';
import { MemoryStore } from '../../api/src/lib/memoryStore';
import type { Deps, Mailer } from '../../api/src/lib/ports';
import { createApiClient, type ApiClient } from '../../src/data/apiClient';
import type { SyncChange, SyncTable } from '../../src/domain/api';
import { normalizeQuery } from '../../src/domain/pealim';

export const SITE = 'https://shoresh.example';
export const START_MS = Date.parse('2026-12-14T09:00:00.000Z');
export const ADMIN_EMAIL = 'owner@example.com';
export const DAY_MS = 24 * 60 * 60 * 1000;

type Handler = (deps: Deps, request: HttpRequest) => Promise<HttpResponseInit>;

const ROUTES: Record<string, Handler> = {
  'POST /api/auth/request': requestCode,
  'POST /api/auth/verify': verifyCode,
  'GET /api/auth/me': me,
  'POST /api/auth/signout': signOut,
  'GET /api/sync': sync,
  'POST /api/sync': sync,
  'POST /api/account/delete': deleteAccount,
  'GET /api/pealim': lookup,
  'GET /api/manage/access': access,
  'GET /api/manage/accounts': accounts,
  'GET /api/manage/account': account,
};

/** One call a device made to the API, as the server saw it. */
export interface ApiCall {
  method: string;
  path: string;
  /** The query string with its `?`, or an empty string. */
  query: string;
  /** The parsed JSON body, or undefined. */
  body: unknown;
  /** The status the server answered; undefined when the request never arrived. */
  status?: number;
}

export interface SentMail {
  to: string;
  code: string;
}

/**
 * The true time (what the server reads) and each device's wall clock, which is the true time plus
 * the device's own offset. Only `Date` is faked: timers stay real, so polling and user-event work.
 */
export class FakeClock {
  trueMs = START_MS;
  offsetMs = 0;

  install(): void {
    vi.useFakeTimers({ toFake: ['Date'], now: this.trueMs + this.offsetMs });
  }

  uninstall(): void {
    vi.useRealTimers();
  }

  private apply(): void {
    vi.setSystemTime(this.trueMs + this.offsetMs);
  }

  tick(ms: number): void {
    this.trueMs += ms;
    this.apply();
  }

  /** Makes the page read the wall clock of a device that is `offsetMs` ahead of (or behind) the true time. */
  setOffset(offsetMs: number): void {
    this.offsetMs = offsetMs;
    this.apply();
  }
}

/** A phone or laptop: its own database, its own cookies and its own connection. */
export class FakeDevice {
  /** The device's own IndexedDB: a second device never shares rows with the first. */
  readonly idb = new IDBFactory();
  readonly jar = new Map<string, string>();
  readonly calls: ApiCall[] = [];
  /** How far this device's wall clock is from the true time (negative: slow). */
  skewMs = 0;
  online = true;
  /**
   * Called before a request is sent; return false to cut that request (the client sees "offline").
   * It may be async: the request waits, and other devices can act meanwhile.
   */
  gate: ((call: ApiCall) => boolean | Promise<boolean>) | undefined;
  readonly fetch: typeof fetch;
  /** A client of the test file's own module copy; use `createApiClient(device.fetch)` from a reloaded copy instead. */
  readonly api: ApiClient;

  constructor(
    readonly name: string,
    private readonly server: FakeServer,
    private readonly address: string,
  ) {
    this.fetch = (input, init) => this.send(input, init);
    this.api = createApiClient(this.fetch);
  }

  /** The calls made to `path` (with the method) so far. */
  callsTo(method: string, path: string): ApiCall[] {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  /** True when the browser holds a session cookie for the site. */
  get hasSession(): boolean {
    return (this.jar.get('shoresh_session') ?? '') !== '';
  }

  private async send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, SITE);
    const method = (init?.method ?? 'GET').toUpperCase();
    const text = typeof init?.body === 'string' ? init.body : undefined;
    const call: ApiCall = { method, path: url.pathname, query: url.search, body: text === undefined ? undefined : (JSON.parse(text) as unknown) };
    this.calls.push(call);
    if (!this.online || (await this.gate?.(call)) === false) throw new TypeError('Failed to fetch');

    const handler = ROUTES[`${method} ${url.pathname}`];
    if (handler === undefined) {
      call.status = 404;
      return new Response(JSON.stringify({ code: 'not-found' }), { status: 404 });
    }
    const headers: Record<string, string> = { 'x-forwarded-for': this.address };
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    // A browser sends the site's origin on a POST and a cookie on every request.
    if (method !== 'GET') headers.origin = SITE;
    const session = this.jar.get('shoresh_session');
    if (session) headers.cookie = `shoresh_session=${session}`;

    const request = new HttpRequest({ method, url: url.href, headers, ...(text !== undefined ? { body: { string: text } } : {}) });
    let answer: HttpResponseInit;
    try {
      answer = await handler(this.server.deps, request);
    } catch (error) {
      // The real host answers 500; a test must notice, so it is also kept.
      this.server.errors.push(error);
      answer = { status: 500, jsonBody: { code: 'server-error' } };
    }
    for (const cookie of answer.cookies ?? []) {
      if (cookie.value === '' || cookie.maxAge === 0) this.jar.delete(cookie.name);
      else this.jar.set(cookie.name, cookie.value ?? '');
    }
    call.status = answer.status ?? 200;
    const responseHeaders: Record<string, string> = { 'content-type': 'application/json' };
    for (const [key, value] of Object.entries(answer.headers ?? {})) responseHeaders[key] = String(value);
    return new Response(answer.jsonBody === undefined ? '' : JSON.stringify(answer.jsonBody), { status: call.status, headers: responseHeaders });
  }
}

export class FakeServer {
  readonly store = new MemoryStore();
  readonly mails: SentMail[] = [];
  readonly clock = new FakeClock();
  /** Pages the fake Pealim serves, by the normalised word searched. Made-up markup only. */
  readonly pealimPages = new Map<string, string>();
  /** The words that were searched, in order. */
  readonly pealimSearches: string[] = [];
  /** Errors a handler threw (each was answered 500). A test that expects none checks this is empty. */
  readonly errors: unknown[] = [];
  readonly deps: Deps;
  private devices = 0;

  constructor() {
    const mailer: Mailer = {
      sendCode: async (to, code) => {
        this.mails.push({ to, code });
        return 'sent';
      },
    };
    const fakePealim = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.hostname !== 'www.pealim.com') throw new TypeError(`unexpected host ${url.hostname}`);
      const word = normalizeQuery(url.searchParams.get('q') ?? '');
      this.pealimSearches.push(word);
      const page = this.pealimPages.get(word);
      return new Response(page ?? '<html><body>No results for this search.</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    };
    this.deps = {
      store: this.store,
      mailer,
      now: () => new Date(this.clock.trueMs),
      baseUrl: SITE,
      fetch: fakePealim as typeof fetch,
      adminEmails: new Set([ADMIN_EMAIL]),
    };
  }

  /** A new device with its own database and cookies, and its own address (the per-address limit counts them apart). */
  device(name: string): FakeDevice {
    this.devices += 1;
    return new FakeDevice(name, this, `203.0.113.${this.devices}`);
  }

  /** The newest code mailed to `email`; throws when none was sent. */
  codeFor(email: string): string {
    const mail = [...this.mails].reverse().find((m) => m.to === email.trim().toLowerCase());
    if (!mail) throw new Error(`no code was mailed to ${email}`);
    return mail.code;
  }

  /** Runs `job` with the page reading `device`'s wall clock, then puts the clock back as it was. */
  async as<T>(device: FakeDevice, job: () => Promise<T>): Promise<T> {
    const before = this.clock.offsetMs;
    this.clock.setOffset(device.skewMs);
    try {
      return await job();
    } finally {
      this.clock.setOffset(before);
    }
  }

  /** Every row the account holds on the server, by `table:id`, read through the real pull code. A deletion has `row: null`. */
  async rows(accountId: string): Promise<Map<string, SyncChange>> {
    const out = new Map<string, SyncChange>();
    let page = await pullChanges(this.deps, accountId, 0);
    for (;;) {
      for (const change of page.changes) out.set(`${change.table}:${change.id}`, change);
      if (page.next === undefined) return out;
      const cursor = decodeCursor(page.next);
      if (!cursor) throw new Error('the server gave a cursor it cannot read');
      page = await pullChanges(this.deps, accountId, 0, cursor);
    }
  }

  /** The sequence number of the account's last write: a client that has pulled everything saved this one. */
  async lastSeq(accountId: string): Promise<number> {
    return Number((await this.store.get('items', accountId, COUNTER_ROW))?.last ?? 0);
  }

  /** The live (not deleted) rows of one table on the server, by id. */
  async liveRows<T = Record<string, unknown>>(accountId: string, table: SyncTable): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    for (const change of (await this.rows(accountId)).values()) if (change.table === table && change.row !== null) out.set(change.id, change.row as T);
    return out;
  }

  /** How many stored rows of any kind the account still has (its sync rows and counter). */
  async storedRowCount(accountId: string): Promise<number> {
    return (await this.store.query('items', accountId, { limit: 100_000 })).entities.length;
  }
}
