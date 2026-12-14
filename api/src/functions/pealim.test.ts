// @vitest-environment node
import { HttpRequest } from '@azure/functions';
import { describe, expect, it, vi } from 'vitest';
import type { PealimResult } from '../../../src/domain/api';
import { findOrCreateAccount, startSession } from '../lib/auth';
import { hashKey } from '../lib/limits';
import { MemoryStore } from '../lib/memoryStore';
import type { Deps } from '../lib/ports';
import { lookup } from './pealim';

const ORIGIN = 'https://shoresh.example';

// Made-up entries.
function row(hebrew: string, root: string, pos: string, meaning: string, transcription = 'tr'): string {
  return `<tr><td><span class="menukad">${hebrew}</span><span class="dict-transcription">${transcription}</span></td><td>${root}</td><td>${pos}</td><td>${meaning}</td></tr>`;
}
/** The English page padded with a comment to exactly `bytes` bytes. */
function padTo(bytes: number): string {
  const base = Buffer.byteLength(ENGLISH_PAGE) + '<!---->'.length;
  return `${ENGLISH_PAGE}<!--${'x'.repeat(bytes - base)}-->`;
}
function tablePage(...rows: string[]): string {
  return `<html><body><table class="table dict-table-t"><tbody>${rows.join('')}</tbody></table></body></html>`;
}
const ENGLISH_PAGE = tablePage(
  row('גלוס', '-', 'noun', 'gloss, glow', 'glos'),
  row('לִגְמוֹט', 'גמט', 'verb', 'to glide', 'ligmot'),
  row('זִגֵּל', 'זגל', 'verb', 'to carve; to glow', 'zigel'),
);
const HEBREW_PAGE = `<div class="verb-search-result"><div class="verb-search-lemma"><span class="menukad">גלוס</span></div><div class="verb-search-meaning">glow</div><div class="verb-search-root">Root: -</div><div class="verb-search-binyan">Part of speech: noun</div></div>`;

type Call = { url: string; init: RequestInit | undefined };

function setup(respond: (call: Call) => Response | Promise<Response> = () => new Response(ENGLISH_PAGE, { status: 200 })) {
  const clock = { time: Date.UTC(2026, 0, 1) };
  const calls: Call[] = [];
  const store = new MemoryStore();
  const deps: Deps = {
    store,
    mailer: { sendCode: async () => 'sent' },
    now: () => new Date(clock.time),
    baseUrl: ORIGIN,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const call = { url: String(input), init };
      calls.push(call);
      return respond(call);
    }) as typeof fetch,
  };
  return { deps, clock, calls, store };
}

async function signIn(deps: Deps, email = 'a@example.com'): Promise<string> {
  const account = await findOrCreateAccount(deps, email);
  const session = await startSession(deps, account.accountId);
  return `shoresh_session=${session.token}`;
}

function req(query: string, cookie?: string): HttpRequest {
  return new HttpRequest({ method: 'GET', url: `${ORIGIN}/api/pealim${query}`, headers: cookie ? { cookie } : {} });
}

describe('GET /api/pealim', () => {
  it('ranks an English lookup and sends one request to the lookup address', async () => {
    const { deps, calls } = setup();
    const cookie = await signIn(deps);
    const response = await lookup(deps, req('?q=%20Glow%20', cookie));
    expect(response.status).toBe(200);
    const body = response.jsonBody as PealimResult;
    expect(body.word).toBe('glow');
    expect(body.matches.map((e) => e.meaning)).toEqual(['gloss, glow', 'to carve; to glow']);
    expect(body.others.map((e) => e.meaning)).toEqual(['to glide']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://www.pealim.com/search/?q=glow');
    expect(calls[0]?.init?.redirect).toBe('manual');
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(calls[0]?.init?.headers ?? {})).toEqual(['accept']);
  });

  it('answers a Hebrew lookup with the matching entry first and no others', async () => {
    const { deps, calls } = setup(() => new Response(HEBREW_PAGE, { status: 200 }));
    const cookie = await signIn(deps);
    const response = await lookup(deps, req(`?q=${encodeURIComponent('גלוס')}`, cookie));
    expect(response.status).toBe(200);
    expect(response.jsonBody).toMatchObject({ word: 'גלוס', matches: [{ hebrew: 'גלוס', meaning: 'glow' }], others: [] });
    expect(calls[0]?.url).toBe(`https://www.pealim.com/search/?q=${encodeURIComponent('גלוס')}`);
  });

  it('turns a curly apostrophe into a straight one', async () => {
    const { deps, calls } = setup();
    const cookie = await signIn(deps);
    await lookup(deps, req(`?q=${encodeURIComponent('don’t')}`, cookie));
    expect(calls[0]?.url).toBe("https://www.pealim.com/search/?q=don't");
  });

  it('caps the lists at 20 matches and 5 others', async () => {
    const rows = [...Array.from({ length: 30 }, (_, i) => row(`מ${i}`, '-', 'noun', 'glow')), ...Array.from({ length: 9 }, (_, i) => row(`נ${i}`, '-', 'noun', 'other'))];
    const { deps } = setup(() => new Response(tablePage(...rows), { status: 200 }));
    const cookie = await signIn(deps);
    const body = (await lookup(deps, req('?q=glow', cookie))).jsonBody as PealimResult;
    expect(body.matches).toHaveLength(20);
    expect(body.others).toHaveLength(5);
  });

  it('answers 401 signed-out before any limit is used or Pealim is called', async () => {
    const { deps, calls, store } = setup();
    for (const [query, cookie] of [['?q=glow', undefined], ['?q=glow', 'shoresh_session=nope'], ['', undefined], ['?q=a%00b', undefined]] as const) {
      const response = await lookup(deps, req(query, cookie));
      expect(response.status).toBe(401);
      expect(response.jsonBody).toEqual({ code: 'signed-out' });
    }
    expect(calls).toHaveLength(0);
    expect((await store.query('limits', 'limit')).entities).toHaveLength(0);
  });

  it.each([
    ['missing', ''],
    ['empty', '?q='],
    ['blank', '?q=%20%20'],
    ['only direction marks', '?q=%E2%80%8F'],
    ['over 60 characters', `?q=${'a'.repeat(61)}`],
    ['control character', '?q=a%00b'],
    ['newline', '?q=a%0Ab'],
  ])('answers 400 bad-request for a %s search without using a limit', async (_name, query) => {
    const { deps, calls, store } = setup();
    const cookie = await signIn(deps);
    const response = await lookup(deps, req(query, cookie));
    expect(response.status).toBe(400);
    expect(response.jsonBody).toEqual({ code: 'bad-request' });
    expect(calls).toHaveLength(0);
    expect((await store.query('limits', 'limit')).entities).toHaveLength(0);
  });

  it('accepts exactly 60 characters', async () => {
    const { deps, calls } = setup();
    const cookie = await signIn(deps);
    expect((await lookup(deps, req(`?q=${'a'.repeat(60)}`, cookie))).status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('allows one request per second in total, across accounts', async () => {
    const { deps, clock, calls } = setup();
    const first = await signIn(deps, 'a@example.com');
    const second = await signIn(deps, 'b@example.com');
    expect((await lookup(deps, req('?q=glow', first))).status).toBe(200);
    const refused = await lookup(deps, req('?q=glow', second));
    expect(refused.status).toBe(429);
    expect(refused.jsonBody).toEqual({ code: 'too-many' });
    expect((refused.headers as Record<string, string>)['Retry-After']).toBe('1');
    expect(calls).toHaveLength(1);
    clock.time += 999;
    expect((await lookup(deps, req('?q=glow', second))).status).toBe(429);
    clock.time += 1;
    expect((await lookup(deps, req('?q=glow', second))).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it('does not count a request refused by the shared slot against the account', async () => {
    const { deps, store } = setup();
    const first = await signIn(deps, 'a@example.com');
    const second = await signIn(deps, 'b@example.com');
    await lookup(deps, req('?q=glow', first));
    expect((await lookup(deps, req('?q=glow', second))).status).toBe(429);
    const account = await findOrCreateAccount(deps, 'b@example.com');
    expect(await store.get('limits', 'limit', hashKey(`pealim-account:${account.accountId}`))).toBeUndefined();
  });

  it('allows 300 lookups per account per day', async () => {
    const { deps, clock, calls } = setup();
    const cookie = await signIn(deps);
    for (let i = 0; i < 300; i += 1) {
      clock.time += 1000;
      expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(200);
    }
    clock.time += 1000;
    const refused = await lookup(deps, req('?q=glow', cookie));
    expect(refused.status).toBe(429);
    // The day window opened at the first lookup, 300 seconds ago.
    expect((refused.headers as Record<string, string>)['Retry-After']).toBe(String(86_400 - 300));
    expect(calls).toHaveLength(300);
    // The account keeps asking in the same second: it never uses the shared slot, so another account is served.
    for (let i = 0; i < 3; i += 1) expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(429);
    const neighbour = await signIn(deps, 'c@example.com');
    expect((await lookup(deps, req('?q=glow', neighbour))).status).toBe(200);
    expect(calls).toHaveLength(301);
    clock.time += (86_400 - 300) * 1000 - 1;
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(429);
    clock.time += 1;
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(200);
  });

  it.each([403, 429])('answers 503 pealim-refused on Pealim %i and pauses for 10 minutes without calling it', async (status) => {
    const { deps, clock, calls } = setup(() => new Response('no', { status }));
    const cookie = await signIn(deps);
    const refused = await lookup(deps, req('?q=glow', cookie));
    expect(refused.status).toBe(503);
    expect(refused.jsonBody).toEqual({ code: 'pealim-refused' });
    expect((refused.headers as Record<string, string>)['Retry-After']).toBe('600');
    expect(calls).toHaveLength(1);

    clock.time += 300_000;
    const paused = await lookup(deps, req('?q=other', cookie));
    expect(paused.status).toBe(503);
    expect(paused.jsonBody).toEqual({ code: 'pealim-refused' });
    expect(calls).toHaveLength(1);

    clock.time += 299_999;
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(503);
    expect(calls).toHaveLength(1);
    clock.time += 1;
    const again = await lookup(deps, req('?q=glow', cookie));
    expect(again.status).toBe(503);
    expect(calls).toHaveLength(2);
  });

  it('lifts the pause after 10 minutes', async () => {
    let refuse = true;
    const { deps, clock, calls } = setup(() => (refuse ? new Response('no', { status: 403 }) : new Response(ENGLISH_PAGE, { status: 200 })));
    const cookie = await signIn(deps);
    await lookup(deps, req('?q=glow', cookie));
    refuse = false;
    clock.time += 599_999;
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(503);
    expect(calls).toHaveLength(1);
    clock.time += 1;
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it('answers 502 pealim-failed for a redirect, a server error and a network failure', async () => {
    const answers: Array<() => Response> = [
      () => new Response(ENGLISH_PAGE, { status: 302, headers: { location: 'https://evil.example/' } }),
      () => new Response(ENGLISH_PAGE, { status: 500 }),
      () => { throw new TypeError('network'); },
    ];
    for (const answer of answers) {
      const { deps, calls } = setup(answer);
      const cookie = await signIn(deps);
      const response = await lookup(deps, req('?q=glow', cookie));
      expect(response.status).toBe(502);
      expect(response.jsonBody).toEqual({ code: 'pealim-failed' });
      expect(calls).toHaveLength(1);
    }
  });

  it('gives the request a 15-second limit and answers 502 when it passes', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('timed out', 'TimeoutError')));
    try {
      const { deps, calls } = setup(({ init }) => (init?.signal?.aborted ? Promise.reject(init.signal.reason) : new Response(ENGLISH_PAGE, { status: 200 })));
      const cookie = await signIn(deps);
      const response = await lookup(deps, req('?q=glow', cookie));
      expect(timeout).toHaveBeenCalledWith(15_000);
      expect(response.status).toBe(502);
      expect(response.jsonBody).toEqual({ code: 'pealim-failed' });
      expect(calls).toHaveLength(1);
    } finally {
      timeout.mockRestore();
    }
  });

  it('answers 502 for an unexpected layout and for a page that is too big', async () => {
    const pages = ['<html><body>something else</body></html>', tablePage(row('', '-', 'noun', 'glow')), padTo(150_001)];
    for (const page of pages) {
      const { deps, calls } = setup(() => new Response(page, { status: 200 }));
      const cookie = await signIn(deps);
      const response = await lookup(deps, req('?q=glow', cookie));
      expect(response.status).toBe(502);
      expect(response.jsonBody).toEqual({ code: 'pealim-failed' });
      expect(calls).toHaveLength(1);
    }
  });

  it('reads a page of exactly 150000 bytes', async () => {
    const page = padTo(150_000);
    expect(Buffer.byteLength(page)).toBe(150_000);
    const { deps } = setup(() => new Response(page, { status: 200 }));
    const cookie = await signIn(deps);
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(200);
  });

  it('answers 502 when the declared size is too big, and accepts a declared 150000', async () => {
    const declared = (size: number) => setup(() => new Response(ENGLISH_PAGE, { status: 200, headers: { 'content-length': String(size) } })).deps;
    const ok = declared(150_000);
    expect((await lookup(ok, req('?q=glow', await signIn(ok)))).status).toBe(200);
    const { deps } = setup(() => new Response(ENGLISH_PAGE, { status: 200, headers: { 'content-length': '150001' } }));
    const cookie = await signIn(deps);
    expect((await lookup(deps, req('?q=glow', cookie))).status).toBe(502);
  });

  it('answers a page that says there are no results with empty lists', async () => {
    const { deps } = setup(() => new Response('<p>No results for glow</p>', { status: 200 }));
    const cookie = await signIn(deps);
    expect((await lookup(deps, req('?q=glow', cookie))).jsonBody).toEqual({ word: 'glow', matches: [], others: [] });
  });

  it('stores nothing from the page and logs nothing', async () => {
    const { deps, store } = setup();
    const cookie = await signIn(deps);
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((name) => {
      const original = console[name];
      console[name] = (...args: unknown[]) => { logged.push(args); };
      return () => { console[name] = original; };
    });
    try {
      await lookup(deps, req('?q=glow', cookie));
    } finally {
      spies.forEach((restore) => restore());
    }
    expect(logged).toEqual([]);
    const limits = (await store.query('limits', 'limit')).entities;
    expect(JSON.stringify(limits)).not.toContain('gloss');
    expect(JSON.stringify([...(await store.query('limits', 'pealim')).entities])).not.toContain('gloss');
  });
});
