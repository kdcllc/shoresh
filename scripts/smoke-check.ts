// Post-deploy smoke check: proves a base URL serves exactly the build in a dist folder and that its
// API answers GET /api/health with ok: true (and, when GITHUB_SHA is set, with that build).
// Usage: node scripts/smoke-check.ts <base-url> <dist-dir> [--attempts N] [--delay-ms N]
// Exit codes: 0 healthy, 1 check failed, 2 usage error. Runs with Node type stripping, no dependencies.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type FetchFn = typeof fetch;

export interface CheckOptions {
  baseUrl: string;
  distDir: string;
  fetch?: FetchFn;
}

export interface WaitOptions extends CheckOptions {
  attempts: number;
  delayMs: number;
  delay?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

interface Args {
  baseUrl: string;
  distDir: string;
  attempts: number;
  delayMs: number;
}

const REQUEST_TIMEOUT_MS = 15_000;
const USAGE = 'usage: node scripts/smoke-check.ts <base-url> <dist-dir> [--attempts N] [--delay-ms N]';

function describe(error: unknown): string {
  if (error instanceof Error) {
    const inner = error.cause instanceof AggregateError ? error.cause.errors : [error.cause];
    const reasons = inner.filter((e) => e instanceof Error).map((e) => e.message);
    const cause = reasons.length > 0 ? ` (${reasons.join('; ')})` : '';
    return `${error.message}${cause}`;
  }
  return String(error);
}

function readDist(distDir: string, name: string): Buffer {
  return readFileSync(join(distDir, name));
}

function urlFor(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/, '') + path;
}

type Fetched = { problem: string } | { problem?: undefined; res: Response; body: Buffer };

async function fetchPath(doFetch: FetchFn, baseUrl: string, path: string): Promise<Fetched> {
  const url = urlFor(baseUrl, path);
  try {
    const res = await doFetch(url, { redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return { res, body: Buffer.from(await res.arrayBuffer()) };
  } catch (error) {
    return { problem: `${path}: expected a response from ${url}, got error: ${describe(error)}` };
  }
}

async function checkBody(doFetch: FetchFn, baseUrl: string, path: string, expected: Buffer, name: string): Promise<string[]> {
  const fetched = await fetchPath(doFetch, baseUrl, path);
  if (fetched.problem !== undefined) return [fetched.problem];
  const { res, body } = fetched;
  if (res.status !== 200) return [`${path}: expected status 200, got ${res.status}`];
  if (!body.equals(expected)) {
    return [`${path}: expected a body identical to dist/${name} (${expected.length} bytes), got ${body.length} bytes with different content`];
  }
  return [];
}

async function checkManifest(doFetch: FetchFn, baseUrl: string): Promise<string[]> {
  const path = '/manifest.webmanifest';
  const fetched = await fetchPath(doFetch, baseUrl, path);
  if (fetched.problem !== undefined) return [fetched.problem];
  const { res } = fetched;
  if (res.status !== 200) return [`${path}: expected status 200, got ${res.status}`];
  const type = res.headers.get('content-type') ?? '(none)';
  if (!type.toLowerCase().startsWith('application/manifest+json')) {
    return [`${path}: expected content type application/manifest+json, got ${type}`];
  }
  return [];
}

async function checkCsp(doFetch: FetchFn, baseUrl: string): Promise<string[]> {
  const fetched = await fetchPath(doFetch, baseUrl, '/');
  if (fetched.problem !== undefined) return [fetched.problem];
  const { res } = fetched;
  if (!res.headers.get('content-security-policy')) {
    return ['/: expected a Content-Security-Policy header, got none'];
  }
  return [];
}

async function checkHealth(doFetch: FetchFn, baseUrl: string): Promise<string[]> {
  const path = '/api/health';
  const fetched = await fetchPath(doFetch, baseUrl, path);
  if (fetched.problem !== undefined) return [fetched.problem];
  const { res, body } = fetched;
  if (res.status !== 200) return [`${path}: expected status 200, got ${res.status}`];
  let data: unknown;
  try {
    data = JSON.parse(body.toString('utf8'));
  } catch {
    return [`${path}: expected a JSON body, got ${res.headers.get('content-type') ?? 'no content type'} that is not JSON`];
  }
  const answer = typeof data === 'object' && data !== null ? (data as { ok?: unknown; build?: unknown }) : {};
  if (answer.ok !== true) return [`${path}: expected ok: true in the body`];
  const expectedBuild = process.env.GITHUB_SHA;
  if (expectedBuild && answer.build !== expectedBuild) {
    return [`${path}: expected build ${expectedBuild}, got ${typeof answer.build === 'string' ? answer.build : '(none)'}`];
  }
  return [];
}

/** Resolves to a list of problems; empty means the site serves exactly this build. */
export async function checkSite(options: CheckOptions): Promise<string[]> {
  const doFetch = options.fetch ?? fetch;
  const index = readDist(options.distDir, 'index.html');
  const sw = readDist(options.distDir, 'sw.js');
  const results = await Promise.all([
    checkBody(doFetch, options.baseUrl, '/', index, 'index.html'),
    checkBody(doFetch, options.baseUrl, '/words/import', index, 'index.html'),
    checkBody(doFetch, options.baseUrl, '/sw.js', sw, 'sw.js'),
    checkManifest(doFetch, options.baseUrl),
    checkCsp(doFetch, options.baseUrl),
    checkHealth(doFetch, options.baseUrl),
  ]);
  return results.flat();
}

/** Retries checkSite until healthy or out of attempts; resolves to the last problem list. */
export async function waitForSite(options: WaitOptions): Promise<string[]> {
  const delay = options.delay ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const log = options.log ?? console.log;
  let problems: string[] = [];
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    problems = await checkSite(options);
    if (problems.length === 0) return problems;
    log(`attempt ${attempt}/${options.attempts}: ${problems.length} problem(s)`);
    if (attempt < options.attempts) await delay(options.delayMs);
  }
  return problems;
}

function positiveInt(value: string | undefined): number | null {
  return value !== undefined && /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

function parseArgs(argv: string[]): Args | string {
  const positional: string[] = [];
  let attempts = 30;
  let delayMs = 10_000;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--attempts' || arg === '--delay-ms') {
      const value = positiveInt(argv[++i]);
      if (value === null) return `${arg} needs a positive integer`;
      if (arg === '--attempts') attempts = value;
      else delayMs = value;
    } else if (arg.startsWith('--')) {
      return `unknown option ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  const [baseUrl, distDir] = positional;
  if (positional.length !== 2 || !baseUrl || !distDir) return 'expected a base URL and a dist folder';
  let protocol: string;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    return `not a valid URL: ${baseUrl}`;
  }
  if (protocol !== 'http:' && protocol !== 'https:') return `only http: and https: URLs are accepted, got ${protocol}`;
  return { baseUrl, distDir: resolve(distDir), attempts, delayMs };
}

function missingDistFile(distDir: string): string | null {
  for (const name of ['index.html', 'sw.js']) {
    try {
      readDist(distDir, name);
    } catch {
      return `${join(distDir, name)} not found or unreadable; run "npm run build" first`;
    }
  }
  return null;
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    console.error(`${args}\n${USAGE}`);
    return 2;
  }
  const missing = missingDistFile(args.distDir);
  if (missing) {
    console.error(missing);
    return 2;
  }
  const problems = await waitForSite(args);
  if (problems.length === 0) {
    console.log(`ok: ${args.baseUrl} serves the build in ${args.distDir}`);
    return 0;
  }
  console.error(`FAILED after ${args.attempts} attempt(s): ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  return 1;
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
