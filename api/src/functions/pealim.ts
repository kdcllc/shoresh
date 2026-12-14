// GET /api/pealim?q=word: looks a word up on Pealim for a signed-in learner. Nothing from the page is stored or logged.
import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import type { PealimResult } from '../../../src/domain/api';
import { normalizeQuery, parseSearchPage, pealimLookupUrl, sortEntries } from '../../../src/domain/pealim';
import { requireAccount } from '../lib/auth';
import { withDeps } from '../lib/deps';
import { fail, json } from '../lib/http';
import { hashKey, LIMITS_PARTITION, take } from '../lib/limits';
import type { Deps } from '../lib/ports';

export const MAX_WORD_LENGTH = 60;
export const MAX_MATCHES = 20;
export const MAX_OTHERS = 5;
export const FETCH_TIMEOUT_MS = 15_000;
/** Real pages are about 25 KB; some of the page parsing is quadratic on broken input, so stop far below 2 MB. */
export const MAX_PAGE_BYTES = 150_000;
export const PAUSE_MS = 10 * 60_000;
export const PEALIM_LIMITS = {
  totalSecond: { max: 1, windowSeconds: 1 },
  accountDay: { max: 300, windowSeconds: 24 * 60 * 60 },
} as const;

const CONTROL = /\p{Cc}/u;
const PAUSE_PARTITION = 'pealim';
const PAUSE_ROW = 'pause';

/** The normalised word, or undefined when the search is empty, too long or has control characters. */
function readWord(request: HttpRequest): string | undefined {
  const raw = request.query.get('q');
  if (raw === null || CONTROL.test(raw)) return undefined;
  const word = normalizeQuery(raw).replace(/’/g, "'");
  return word === '' || [...word].length > MAX_WORD_LENGTH ? undefined : word;
}

async function pausedForSeconds(deps: Deps): Promise<number> {
  const row = await deps.store.get('limits', PAUSE_PARTITION, PAUSE_ROW);
  const until = typeof row?.until === 'number' ? row.until : 0;
  const left = until - deps.now().getTime();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** The page text, or undefined when it is too big. Throws when the connection fails or the time limit passes. */
async function readPage(response: Response): Promise<string | undefined> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function lookup(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const signedIn = await requireAccount(deps, request);
  if (!signedIn.ok) return signedIn.response;
  const word = readWord(request);
  if (word === undefined) return fail(400, 'bad-request');

  const paused = await pausedForSeconds(deps);
  if (paused > 0) return fail(503, 'pealim-refused', paused);

  // An account over its daily limit must not use the shared slot: look at its counter first, count its use last.
  const accountKey = `pealim-account:${signedIn.value.account.accountId}`;
  const { max, windowSeconds } = PEALIM_LIMITS.accountDay;
  const counter = await deps.store.get('limits', LIMITS_PARTITION, hashKey(accountKey));
  const start = typeof counter?.windowStart === 'number' ? counter.windowStart : undefined;
  const now = deps.now().getTime();
  if (start !== undefined && now >= start && now < start + windowSeconds * 1000 && typeof counter?.count === 'number' && counter.count >= max) {
    return fail(429, 'too-many', Math.max(1, Math.ceil((start + windowSeconds * 1000 - now) / 1000)));
  }
  const shared = await take(deps, 'pealim-total-second', PEALIM_LIMITS.totalSecond.max, PEALIM_LIMITS.totalSecond.windowSeconds);
  if (!shared.ok) return fail(429, 'too-many', shared.retryAfterSeconds);
  const own = await take(deps, accountKey, max, windowSeconds);
  if (!own.ok) return fail(429, 'too-many', own.retryAfterSeconds);

  let html: string | undefined;
  let refused = false;
  try {
    const response = await deps.fetch(pealimLookupUrl(word), {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status === 403 || response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      refused = true;
    } else if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
    } else {
      html = await readPage(response);
    }
  } catch {
    return fail(502, 'pealim-failed');
  }
  if (refused) {
    await deps.store.write('limits', { kind: 'upsert', entity: { partition: PAUSE_PARTITION, row: PAUSE_ROW, until: deps.now().getTime() + PAUSE_MS } });
    return fail(503, 'pealim-refused', Math.ceil(PAUSE_MS / 1000));
  }
  if (html === undefined) return fail(502, 'pealim-failed');

  let result: PealimResult;
  try {
    const sorted = sortEntries(word, parseSearchPage(html));
    result = { word, matches: sorted.matches.slice(0, MAX_MATCHES), others: sorted.others.slice(0, MAX_OTHERS) };
  } catch {
    return fail(502, 'pealim-failed');
  }
  return json(200, result);
}

app.http('pealim', { methods: ['GET'], authLevel: 'anonymous', route: 'pealim', handler: withDeps(lookup) });
