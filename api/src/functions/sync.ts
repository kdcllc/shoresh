import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { MAX_PUSH_BYTES, MAX_PUSH_CHANGES } from '../../../src/domain/api';
import { withDeps } from '../lib/deps';
import { checkOrigin, fail, json, readJson } from '../lib/http';
import { AccountGoneError, BadCursorError, decodeCursor, pullChanges, pushChanges, requireOwnAccount, SyncBusyError } from '../lib/items';
import type { Deps } from '../lib/ports';

const SINCE_PATTERN = /^\d{1,15}$/;
const MAX_NEXT_LENGTH = 8000;

export async function push(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const blocked = checkOrigin(request, deps.baseUrl);
  if (blocked) return blocked;
  const signedIn = await requireOwnAccount(deps, request);
  if (!signedIn.ok) return signedIn.response;
  const parsed = await readJson(request, MAX_PUSH_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return fail(400, 'bad-request');
  const { changes } = body as { changes?: unknown };
  if (!Array.isArray(changes)) return fail(400, 'bad-request');
  if (changes.length > MAX_PUSH_CHANGES) return fail(413, 'too-large');
  try {
    return json(200, await pushChanges(deps, signedIn.value.account.accountId, changes));
  } catch (error) {
    if (error instanceof SyncBusyError) return fail(503, 'server-error', 1);
    if (error instanceof AccountGoneError) return fail(401, 'signed-out');
    throw error;
  }
}

export async function pull(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const signedIn = await requireOwnAccount(deps, request);
  if (!signedIn.ok) return signedIn.response;
  const sinceText = request.query.get('since');
  if (sinceText !== null && !SINCE_PATTERN.test(sinceText)) return fail(400, 'bad-request');
  const since = sinceText === null ? 0 : Number(sinceText);
  const nextText = request.query.get('next');
  let cursor;
  if (nextText !== null) {
    cursor = nextText.length <= MAX_NEXT_LENGTH ? decodeCursor(nextText) : undefined;
    if (!cursor) return fail(400, 'bad-request');
  }
  try {
    return json(200, await pullChanges(deps, signedIn.value.account.accountId, since, cursor));
  } catch (error) {
    if (error instanceof BadCursorError) return fail(400, 'bad-request');
    throw error;
  }
}

export async function sync(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  return request.method.toUpperCase() === 'POST' ? push(deps, request) : pull(deps, request);
}

app.http('sync', { methods: ['GET', 'POST'], authLevel: 'anonymous', route: 'sync', handler: withDeps(sync) });
