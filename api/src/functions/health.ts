import { app, type HttpResponseInit } from '@azure/functions';
import { fail, guard, json } from '../lib/http';

const REQUIRED_SETTINGS = ['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL'] as const;

export async function health(): Promise<HttpResponseInit> {
  if (REQUIRED_SETTINGS.some((name) => !process.env[name])) return fail(503, 'not-configured');
  return json(200, { ok: true, build: process.env.APP_BUILD ?? 'dev' });
}

app.http('health', { methods: ['GET'], authLevel: 'anonymous', route: 'health', handler: guard(health) });
