import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSite, waitForSite } from '../../scripts/smoke-check';

const SCRIPT = resolve(__dirname, '../../scripts/smoke-check.ts');
const INDEX = '<!doctype html><title>shoresh build 1</title>';
const SW = 'self.addEventListener("fetch", () => {}); // build 1';
const BASE = 'https://site.test';

const BUILD = 'abc123def';
const HEALTH_OK = JSON.stringify({ ok: true, build: BUILD });

let root: string;
let dist: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'smoke-check-'));
  dist = join(root, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), INDEX);
  writeFileSync(join(dist, 'sw.js'), SW);
});

// CI defines GITHUB_SHA, so every test sets or clears it itself.
beforeEach(() => {
  vi.stubEnv('GITHUB_SHA', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Served {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

const healthy: Record<string, Served> = {
  '/': { body: INDEX, headers: { 'content-security-policy': "default-src 'self'" } },
  '/words/import': { body: INDEX },
  '/sw.js': { body: SW },
  '/manifest.webmanifest': { body: '{}', headers: { 'content-type': 'application/manifest+json' } },
  '/api/health': { body: HEALTH_OK, headers: { 'content-type': 'application/json' } },
};

/** A fake fetch serving `routes` (merged over the healthy site); records every requested URL. */
function fakeFetch(overrides: Record<string, Served | Error> = {}) {
  const routes: Record<string, Served | Error> = { ...healthy, ...overrides };
  const fn = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname;
    const route = routes[path];
    if (route === undefined) return new Response('not found', { status: 404 });
    if (route instanceof Error) throw route;
    // Like the real fetch, follow a redirect unless the caller asks for `redirect: 'manual'`.
    const location = route.headers?.location;
    if (location && init?.redirect !== 'manual') return fakeFetch(overrides)(new URL(location, String(input)), init);
    return new Response(route.body ?? '', { status: route.status ?? 200, headers: route.headers });
  });
  return fn as unknown as typeof fetch & typeof fn;
}

describe('checkSite', () => {
  it('reports no problems for a site serving exactly the build', async () => {
    const fetchFn = fakeFetch();
    expect(await checkSite({ baseUrl: BASE, distDir: dist, fetch: fetchFn })).toEqual([]);
    const urls = fetchFn.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual(
      expect.arrayContaining([`${BASE}/`, `${BASE}/words/import`, `${BASE}/sw.js`, `${BASE}/manifest.webmanifest`, `${BASE}/api/health`]),
    );
  });

  it('flags a stale index.html', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/': { body: 'old build', headers: healthy['/']?.headers } }) });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^\/: expected a body identical to dist\/index\.html/);
  });

  it('flags a deep link that returns 404', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/words/import': { status: 404 } }) });
    expect(problems).toEqual(['/words/import: expected status 200, got 404']);
  });

  it('flags a redirect (302) on the deep link', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/words/import': { status: 302, headers: { location: '/' } } }) });
    expect(problems).toEqual(['/words/import: expected status 200, got 302']);
  });

  it('flags a deep link that serves a different page', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/words/import': { body: 'old build' } }) });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^\/words\/import: expected a body identical to dist\/index\.html/);
  });

  it('flags a stale sw.js', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/sw.js': { body: SW + ' // old' } }) });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^\/sw\.js: expected a body identical to dist\/sw\.js/);
  });

  it('flags a wrong manifest content type', async () => {
    const problems = await checkSite({
      baseUrl: BASE,
      distDir: dist,
      fetch: fakeFetch({ '/manifest.webmanifest': { body: '{}', headers: { 'content-type': 'text/html' } } }),
    });
    expect(problems).toEqual(['/manifest.webmanifest: expected content type application/manifest+json, got text/html']);
  });

  it('flags a missing Content-Security-Policy header', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/': { body: INDEX } }) });
    expect(problems).toEqual(['/: expected a Content-Security-Policy header, got none']);
  });

  it('turns a rejected fetch into a problem naming the URL and error', async () => {
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/sw.js': new Error('boom') }) });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toBe(`/sw.js: expected a response from ${BASE}/sw.js, got error: boom`);
  });

  it('shows the inner messages of an AggregateError cause', async () => {
    const error = new TypeError('fetch failed', { cause: new AggregateError([new Error('connect ECONNREFUSED ::1'), new Error('connect ECONNREFUSED 127.0.0.1')]) });
    const problems = await checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/sw.js': error }) });
    expect(problems).toEqual([
      `/sw.js: expected a response from ${BASE}/sw.js, got error: fetch failed (connect ECONNREFUSED ::1; connect ECONNREFUSED 127.0.0.1)`,
    ]);
  });

  it('requests the same URLs when the base URL has a trailing slash', async () => {
    const fetchFn = fakeFetch();
    expect(await checkSite({ baseUrl: `${BASE}/`, distDir: dist, fetch: fetchFn })).toEqual([]);
    const urls = fetchFn.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain(`${BASE}/sw.js`);
    expect(urls.some((u) => u.includes('//sw.js') || u.includes('//words'))).toBe(false);
  });
});

describe('API health', () => {
  const check = (health: Served | Error) => checkSite({ baseUrl: BASE, distDir: dist, fetch: fakeFetch({ '/api/health': health }) });

  it('accepts a healthy API when GITHUB_SHA is not set', async () => {
    expect(await check({ body: JSON.stringify({ ok: true, build: 'anything' }) })).toEqual([]);
  });

  it('accepts a healthy API with the same build as GITHUB_SHA', async () => {
    vi.stubEnv('GITHUB_SHA', BUILD);
    expect(await check({ body: HEALTH_OK })).toEqual([]);
  });

  it('rejects a 503 (settings missing)', async () => {
    expect(await check({ status: 503, body: JSON.stringify({ code: 'not-configured' }) })).toEqual(['/api/health: expected status 200, got 503']);
  });

  it('rejects a different build than GITHUB_SHA', async () => {
    vi.stubEnv('GITHUB_SHA', BUILD);
    expect(await check({ body: JSON.stringify({ ok: true, build: 'old' }) })).toEqual([`/api/health: expected build ${BUILD}, got old`]);
  });

  it('rejects an answer with no build when GITHUB_SHA is set', async () => {
    vi.stubEnv('GITHUB_SHA', BUILD);
    expect(await check({ body: JSON.stringify({ ok: true }) })).toEqual([`/api/health: expected build ${BUILD}, got (none)`]);
  });

  it('rejects an HTML answer (the single-page fallback)', async () => {
    const problems = await check({ body: INDEX, headers: { 'content-type': 'text/html' } });
    expect(problems).toEqual(['/api/health: expected a JSON body, got text/html that is not JSON']);
  });

  it('rejects ok: false and a non-object body', async () => {
    expect(await check({ body: JSON.stringify({ ok: false }) })).toEqual(['/api/health: expected ok: true in the body']);
    expect(await check({ body: 'null' })).toEqual(['/api/health: expected ok: true in the body']);
  });

  it('rejects a redirect and an unreachable API', async () => {
    expect(await check({ status: 302, headers: { location: '/' } })).toEqual(['/api/health: expected status 200, got 302']);
    expect(await check(new Error('boom'))).toEqual([`/api/health: expected a response from ${BASE}/api/health, got error: boom`]);
  });
});

describe('waitForSite', () => {
  it('stops early once the site turns healthy', async () => {
    let calls = 0;
    const flaky = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      calls++;
      // The first full check (6 requests) sees a stale sw.js; later checks are healthy.
      const stale = calls <= 6;
      return fakeFetch(stale ? { '/sw.js': { body: 'old' } } : {})(input);
    }) as unknown as typeof fetch;
    const delay = vi.fn(async () => {});
    const log = vi.fn();
    const problems = await waitForSite({ baseUrl: BASE, distDir: dist, fetch: flaky, attempts: 5, delayMs: 7, delay, log });
    expect(problems).toEqual([]);
    expect(delay).toHaveBeenCalledTimes(1);
    expect(delay).toHaveBeenCalledWith(7);
    expect(log).toHaveBeenCalledTimes(1);
    expect(calls).toBe(12);
  });

  it('uses exactly the given attempts when never healthy and returns the last problems', async () => {
    let check = 0;
    const fetchFn = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const path = new URL(String(input)).pathname;
      // Problem text changes with the attempt number, so the last attempt is identifiable.
      if (path === '/words/import') check++;
      return fakeFetch({ '/words/import': { status: 500 + check } })(input);
    }) as unknown as typeof fetch;
    const delay = vi.fn(async () => {});
    const problems = await waitForSite({ baseUrl: BASE, distDir: dist, fetch: fetchFn, attempts: 3, delayMs: 1, delay, log: () => {} });
    expect(check).toBe(3);
    expect(delay).toHaveBeenCalledTimes(2);
    expect(problems).toEqual([expect.stringMatching(/^\/words\/import: expected status 200, got 50\d$/)]);
    expect(problems[0]).toContain('got 503');
  });

  it('does not delay after a single failing attempt', async () => {
    const delay = vi.fn(async () => {});
    const problems = await waitForSite({
      baseUrl: BASE,
      distDir: dist,
      fetch: fakeFetch({ '/sw.js': { status: 404 } }),
      attempts: 1,
      delayMs: 1,
      delay,
      log: () => {},
    });
    expect(problems).toEqual(['/sw.js: expected status 200, got 404']);
    expect(delay).not.toHaveBeenCalled();
  });
});

describe('command line', () => {
  function run(args: string[], script = SCRIPT) {
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 20_000 });
  }

  it('exits 2 for an unknown flag', () => {
    const r = run([BASE, dist, '--nope', '--attempts', '1']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('unknown option --nope');
  });

  it('exits 2 for --attempts 0', () => {
    const r = run([BASE, dist, '--attempts', '0']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--attempts needs a positive integer');
  });

  it('exits 2 for an ftp:// URL', () => {
    const r = run(['ftp://example.test', dist, '--attempts', '1']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('only http: and https: URLs are accepted');
  });

  it('exits 2 for a folder without index.html', () => {
    const empty = join(root, 'empty');
    mkdirSync(empty);
    const r = run([BASE, empty]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('index.html not found or unreadable');
  });

  it('exits 1 when run through a symlinked path against a bad site', () => {
    const link = join(root, 'linked-smoke-check.ts');
    symlinkSync(SCRIPT, link);
    // fetch rejects port 1 as a bad port before connecting, so no server is needed; one attempt means no waiting.
    const r = run(['http://127.0.0.1:1', dist, '--attempts', '1'], link);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('FAILED after 1 attempt(s)');
  });
});
