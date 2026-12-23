// Builds Deps once from the app settings. A missing setting is answered as 503 not-configured, never named.
import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import { parseAdminEmails } from './admin';
import { fail, guard } from './http';
import { createAzureMailer, createConsoleMailer, LOCAL_CONSOLE } from './mailer';
import type { Deps } from './ports';
import { createTableStore } from './tableStore';

export class NotConfiguredError extends Error {
  constructor() {
    super('The service is not configured');
    this.name = 'NotConfiguredError';
  }
}

let cached: Deps | undefined;

export function buildDeps(env: Record<string, string | undefined> = process.env): Deps {
  const tables = env.TABLES_CONNECTION_STRING;
  const acs = env.ACS_CONNECTION_STRING;
  const sender = env.ACS_SENDER_ADDRESS;
  const baseUrl = env.APP_BASE_URL;
  if (!tables || !acs || !sender || !baseUrl) throw new NotConfiguredError();
  return {
    store: createTableStore(tables),
    mailer: acs === LOCAL_CONSOLE ? createConsoleMailer() : createAzureMailer(acs, sender),
    now: () => new Date(),
    baseUrl,
    fetch: (...args) => fetch(...args),
    adminEmails: parseAdminEmails(env.ADMIN_EMAILS),
  };
}

/** The Deps of this process, built on first use. */
export function getDeps(): Deps {
  cached ??= buildDeps();
  return cached;
}

/** Test hook: forget the cached Deps. */
export function resetDeps(): void {
  cached = undefined;
}

/** Wraps a `(deps, request)` handler for registration: 503 not-configured when settings are missing, 500 on any other error. */
export function withDeps(handler: (deps: Deps, request: HttpRequest) => Promise<HttpResponseInit>): (request: HttpRequest) => Promise<HttpResponseInit> {
  return guard(async (request: HttpRequest) => {
    let deps: Deps;
    try {
      deps = getDeps();
    } catch (error) {
      if (error instanceof NotConfiguredError) return fail(503, 'not-configured');
      throw error;
    }
    return handler(deps, request);
  });
}
