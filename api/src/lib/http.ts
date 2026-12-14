// Response helpers, cookies and the request guards shared by every function.
import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import type { ApiErrorCode } from '../../../src/domain/api';

export const SESSION_COOKIE = 'shoresh_session';

export function json(status: number, body: unknown): HttpResponseInit {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

export function fail(status: number, code: ApiErrorCode, retryAfterSeconds?: number): HttpResponseInit {
  const response = json(status, { code });
  if (retryAfterSeconds !== undefined) response.headers = { ...(response.headers as Record<string, string>), 'Retry-After': String(retryAfterSeconds) };
  return response;
}

type Handler<A extends unknown[]> = (...args: A) => Promise<HttpResponseInit>;

/** Turns any thrown error into 500 server-error. Only the error's name is logged, never its text. */
export function guard<A extends unknown[]>(handler: Handler<A>): Handler<A> {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (error) {
      console.error('Unhandled error:', error instanceof Error ? error.name : 'unknown');
      return fail(500, 'server-error');
    }
  };
}

/** Reads a JSON body of at most `maxBytes`: 413 too-large, 400 bad-request, otherwise the parsed value. */
export async function readJson(request: HttpRequest, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; response: HttpResponseInit }> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, response: fail(413, 'too-large') };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: fail(400, 'bad-request') };
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return { ok: false, response: fail(413, 'too-large') };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: fail(400, 'bad-request') };
  }
}

/** A non-GET needs `x-shoresh: 1` and, when it carries an Origin, the site's own origin. Returns the 403 or undefined. */
export function checkOrigin(request: HttpRequest, baseUrl: string): HttpResponseInit | undefined {
  if (request.method.toUpperCase() === 'GET') return undefined;
  if (request.headers.get('x-shoresh') !== '1') return fail(403, 'forbidden');
  const origin = request.headers.get('origin');
  if (origin !== null) {
    let expected: string;
    try {
      expected = new URL(baseUrl).origin;
    } catch {
      return fail(403, 'forbidden');
    }
    if (origin !== expected) return fail(403, 'forbidden');
  }
  return undefined;
}

export function readCookie(request: HttpRequest, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

export function sessionCookie(token: string, maxAgeSeconds: number) {
  return { name: SESSION_COOKIE, value: token, httpOnly: true, secure: true, sameSite: 'Lax' as const, path: '/', maxAge: maxAgeSeconds };
}

export function clearedSessionCookie() {
  return sessionCookie('', 0);
}

export function accountHeader(request: HttpRequest): string | undefined {
  return request.headers.get('x-shoresh-account') ?? undefined;
}

/** The last address in x-forwarded-for (the one the platform added), without its port. */
export function clientAddress(request: HttpRequest): string {
  const header = request.headers.get('x-forwarded-for');
  const last = header?.split(',').pop()?.trim();
  if (!last) return 'unknown';
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(last);
  if (bracketed?.[1]) return bracketed[1];
  if (/^[^:]+:\d+$/.test(last)) return last.slice(0, last.lastIndexOf(':'));
  return last;
}
