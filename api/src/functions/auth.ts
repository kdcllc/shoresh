import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { CODE_LENGTH } from '../../../src/domain/api';
import { accountInfo, checkCode, dropCode, endSession, findOrCreateAccount, issueCode, REQUEST_LIMITS, requireAccount, SESSION_TTL_SECONDS, startSession } from '../lib/auth';
import { withDeps } from '../lib/deps';
import { checkOrigin, clearedSessionCookie, clientAddress, fail, json, readCookie, readJson, SESSION_COOKIE, sessionCookie } from '../lib/http';
import { hashKey, take } from '../lib/limits';
import type { Deps } from '../lib/ports';

const MAX_BODY_BYTES = 1024;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Control, invisible and separator characters and , ; < > " ( ) never belong in the address. */
const FORBIDDEN_EMAIL_CHARACTERS = /[\p{C}\p{Z},;<>"()]/u;
const CODE_PATTERN = new RegExp(`^\\d{${CODE_LENGTH}}$`);

function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email) && !FORBIDDEN_EMAIL_CHARACTERS.test(email) ? email : undefined;
}

/** Reads the JSON object body of a POST after the origin check: the object, or the answer to send. */
async function readBody(deps: Deps, request: HttpRequest): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: HttpResponseInit }> {
  const blocked = checkOrigin(request, deps.baseUrl);
  if (blocked) return { ok: false, response: blocked };
  const parsed = await readJson(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed;
  if (typeof parsed.value !== 'object' || parsed.value === null || Array.isArray(parsed.value)) return { ok: false, response: fail(400, 'bad-request') };
  return { ok: true, body: parsed.value as Record<string, unknown> };
}

export async function requestCode(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const read = await readBody(deps, request);
  if (!read.ok) return read.response;
  const email = normalizeEmail(read.body.email);
  if (!email) return fail(400, 'bad-request');

  const checks: Array<[string, { max: number; windowSeconds: number }]> = [
    [`request-email-short:${email}`, REQUEST_LIMITS.perEmail15Minutes],
    [`request-email-day:${email}`, REQUEST_LIMITS.perEmailDay],
    [`request-address:${clientAddress(request)}`, REQUEST_LIMITS.perAddressHour],
    ['request-total-hour', REQUEST_LIMITS.totalHour],
    ['request-total-day', REQUEST_LIMITS.totalDay],
  ];
  for (const [key, limit] of checks) {
    const taken = await take(deps, key, limit.max, limit.windowSeconds);
    if (!taken.ok) return fail(429, 'too-many', taken.retryAfterSeconds);
  }

  const code = await issueCode(deps, email);
  const sent = await deps.mailer.sendCode(email, code);
  if (sent !== 'sent') {
    await dropCode(deps, email, code);
    return fail(503, 'mail-failed');
  }
  return json(202, { ok: true });
}

export async function verifyCode(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const read = await readBody(deps, request);
  if (!read.ok) return read.response;
  const email = normalizeEmail(read.body.email);
  const code = typeof read.body.code === 'string' ? read.body.code.trim() : undefined;
  if (!email || !code || !CODE_PATTERN.test(code)) return fail(400, 'bad-request');

  const checked = await checkCode(deps, email, code);
  if (checked === 'wrong') return fail(400, 'wrong-code');
  if (checked === 'expired') return fail(400, 'code-expired');
  if (checked === 'busy') return fail(429, 'too-many', 1);

  const account = await findOrCreateAccount(deps, email);
  const session = await startSession(deps, account.accountId);
  const response = json(200, accountInfo({ account, sessionEndsAt: session.endsAt, tokenHash: hashKey(session.token) }));
  response.cookies = [sessionCookie(session.token, SESSION_TTL_SECONDS)];
  return response;
}

export async function me(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const blocked = checkOrigin(request, deps.baseUrl);
  if (blocked) return blocked;
  const signedIn = await requireAccount(deps, request);
  if (!signedIn.ok) return signedIn.response;
  return json(200, accountInfo(signedIn.value));
}

export async function signOut(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const blocked = checkOrigin(request, deps.baseUrl);
  if (blocked) return blocked;
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await endSession(deps, token);
  const response = json(200, { ok: true });
  response.cookies = [clearedSessionCookie()];
  return response;
}

app.http('authRequest', { methods: ['POST'], authLevel: 'anonymous', route: 'auth/request', handler: withDeps(requestCode) });
app.http('authVerify', { methods: ['POST'], authLevel: 'anonymous', route: 'auth/verify', handler: withDeps(verifyCode) });
app.http('authMe', { methods: ['GET'], authLevel: 'anonymous', route: 'auth/me', handler: withDeps(me) });
app.http('authSignOut', { methods: ['POST'], authLevel: 'anonymous', route: 'auth/signout', handler: withDeps(signOut) });
