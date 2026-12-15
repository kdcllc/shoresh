// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { health } from './health';

const SETTINGS = ['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL'] as const;

function configure(skip?: string) {
  for (const name of SETTINGS) vi.stubEnv(name, name === skip ? '' : `secret-value-of-${name}`);
}

describe('GET /api/health', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers 200 with the build when all four settings are present', async () => {
    configure();
    vi.stubEnv('APP_BUILD', 'abc123');
    const response = await health();
    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({ ok: true, build: 'abc123' });
  });

  it('reports the build as dev when none is defined', async () => {
    configure();
    vi.stubEnv('APP_BUILD', '');
    delete process.env.APP_BUILD;
    expect((await health()).jsonBody).toEqual({ ok: true, build: 'dev' });
  });

  it.each(SETTINGS)('answers 503 not-configured without naming the setting when %s is missing', async (missing) => {
    configure(missing);
    const response = await health();
    expect(response.status).toBe(503);
    expect(response.jsonBody).toEqual({ code: 'not-configured' });
    expect(JSON.stringify(response)).not.toContain(missing);
  });

  it('sends no-store', async () => {
    configure();
    expect((await health()).headers).toMatchObject({ 'Cache-Control': 'no-store' });
  });
});
