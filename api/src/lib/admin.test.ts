// @vitest-environment node
import { HttpRequest } from '@azure/functions';
import { describe, expect, it } from 'vitest';
import { parseAdminEmails, requireAdmin } from './admin';
import { buildDeps } from './deps';
import { findOrCreateAccount, startSession } from './auth';
import { MemoryStore } from './memoryStore';
import type { Deps } from './ports';

function makeDeps(adminEmails?: ReadonlySet<string>) {
  const deps: Deps = { store: new MemoryStore(), mailer: { sendCode: async () => 'sent' }, now: () => new Date(Date.UTC(2026, 0, 1)), baseUrl: 'https://shoresh.example', fetch, ...(adminEmails ? { adminEmails } : {}) };
  return deps;
}

async function signedInRequest(deps: Deps, email: string): Promise<HttpRequest> {
  const account = await findOrCreateAccount(deps, email);
  const { token } = await startSession(deps, account.accountId);
  return new HttpRequest({ method: 'GET', url: 'https://shoresh.example/api/manage/access', headers: { cookie: `shoresh_session=${token}` } });
}

describe('parseAdminEmails', () => {
  it('splits on commas, semicolons and whitespace, lower-cases and drops empty parts', () => {
    expect([...parseAdminEmails(' A@Example.com,b@example.com;; c@example.com\n\td@EXAMPLE.com ,')]).toStrictEqual(['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']);
  });

  it('gives an empty set for undefined, empty and blank values', () => {
    for (const value of [undefined, '', '  \n ', ' , ; ']) expect(parseAdminEmails(value).size).toBe(0);
  });
});

describe('requireAdmin', () => {
  it('lets an admin through, whatever the case of the stored email', async () => {
    const deps = makeDeps(parseAdminEmails('admin@example.com'));
    expect(await requireAdmin(deps, await signedInRequest(deps, 'Admin@Example.com'))).toMatchObject({ ok: true });
  });

  it('answers 403 forbidden for a signed-in account that is not an admin', async () => {
    const deps = makeDeps(parseAdminEmails('admin@example.com'));
    const result = await requireAdmin(deps, await signedInRequest(deps, 'someone@example.com'));
    expect(result).toMatchObject({ ok: false, response: { status: 403, jsonBody: { code: 'forbidden' } } });
  });

  it('answers 401 signed-out without a session', async () => {
    const deps = makeDeps(parseAdminEmails('admin@example.com'));
    const result = await requireAdmin(deps, new HttpRequest({ method: 'GET', url: 'https://shoresh.example/api/manage/access' }));
    expect(result).toMatchObject({ ok: false, response: { status: 401, jsonBody: { code: 'signed-out' } } });
  });

  it('treats an absent or empty set as nobody', async () => {
    for (const deps of [makeDeps(), makeDeps(new Set())]) {
      const result = await requireAdmin(deps, await signedInRequest(deps, 'admin@example.com'));
      expect(result).toMatchObject({ ok: false, response: { status: 403 } });
    }
  });
});

describe('buildDeps and ADMIN_EMAILS', () => {
  const env = { TABLES_CONNECTION_STRING: 'UseDevelopmentStorage=true', ACS_CONNECTION_STRING: 'local-console', ACS_SENDER_ADDRESS: 'noreply@example.com', APP_BASE_URL: 'https://shoresh.example' };

  it('parses ADMIN_EMAILS into adminEmails', () => {
    expect([...(buildDeps({ ...env, ADMIN_EMAILS: 'A@example.com; b@example.com' }).adminEmails ?? [])]).toStrictEqual(['a@example.com', 'b@example.com']);
  });

  it('does not treat a missing ADMIN_EMAILS as a missing setting: nobody is an admin', () => {
    expect(buildDeps(env).adminEmails?.size).toBe(0);
  });
});
