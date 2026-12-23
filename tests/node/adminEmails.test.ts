import { spawnSync } from 'node:child_process';
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SCRIPT = join(ROOT, 'infra/admin-emails.sh');
const script = readFileSync(SCRIPT, 'utf8');
const bicepparam = readFileSync(join(ROOT, 'infra/setup.bicepparam'), 'utf8');

// A stub az on PATH: it logs its arguments, answers `appsettings list` with STUB_NAMES, and fails with
// status 7 (echoing its arguments to stderr, as a real error might) for the command named in STUB_FAIL.
const AZ = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.STUB_LOG, args.join(' ') + '\\n');
const verb = args[2];
if (args[0] !== 'staticwebapp' || args[1] !== 'appsettings') { console.error('stub az: unexpected command'); process.exit(9); }
if (process.env.STUB_FAIL === verb) { console.error('stub az failure: ' + args.join(' ')); process.exit(7); }
if (verb === 'list') console.log((process.env.STUB_NAMES ?? '').split(' ').filter(Boolean).join('\\n'));
`;

describe('infra/admin-emails.sh with a stub az', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'admin-emails-'));
  const bin = join(tmp, 'bin');
  let counter = 0;
  beforeAll(() => {
    mkdirSync(bin);
    writeFileSync(join(bin, 'az'), AZ);
    chmodSync(join(bin, 'az'), 0o755);
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  function run(env: Record<string, string | undefined>, args: string[] = []) {
    const log = join(tmp, `log-${counter++}.txt`);
    writeFileSync(log, '');
    const base: Record<string, string | undefined> = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, STUB_LOG: log };
    delete base.ADMIN_EMAILS;
    delete base.SITE_NAME;
    delete base.GITHUB_ACTIONS;
    const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', timeout: 30_000, env: { ...base, ...env } });
    return { ...r, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean), output: r.stdout + r.stderr };
  }
  const setCall = (list: string) =>
    `staticwebapp appsettings set --name swa-shoresh --resource-group rg-shoresh --setting-names ADMIN_EMAILS=${list} --output none`;
  const DELETE = 'staticwebapp appsettings delete --name swa-shoresh --resource-group rg-shoresh --setting-names ADMIN_EMAILS --output none';
  const LIST = 'staticwebapp appsettings list --name swa-shoresh --resource-group rg-shoresh --query keys(properties) --output tsv';

  it('is executable and has valid bash syntax', () => {
    expect(() => accessSync(SCRIPT, constants.X_OK)).not.toThrow();
    expect(spawnSync('bash', ['-n', SCRIPT]).status).toBe(0);
    expect(script).toMatch(/^set -euo pipefail$/m);
  });

  it('refuses any argument with exit 2 and calls nothing', () => {
    const r = run({ ADMIN_EMAILS: 'a@example.com' }, ['x']);
    expect(r.status).toBe(2);
    expect(r.calls).toEqual([]);
  });

  it('sets one address', () => {
    const r = run({ ADMIN_EMAILS: 'owner@example.com' });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([setCall('owner@example.com')]);
    expect(r.stdout).toContain('1 admin');
    expect(r.output).not.toContain('example.com');
  });

  it('splits on commas, semicolons, spaces and new lines, lower-cases, and drops duplicates and empty parts', () => {
    const r = run({ ADMIN_EMAILS: ' One@Example.com,two@example.com;;\n three@example.com\t,, ONE@example.COM\n' });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([setCall('one@example.com,two@example.com,three@example.com')]);
    expect(r.stdout).toContain('3 admin');
  });

  it('uses SITE_NAME when it is set', () => {
    const r = run({ ADMIN_EMAILS: 'a@example.com', SITE_NAME: 'swa-other' });
    expect(r.calls).toEqual([setCall('a@example.com').replace('--name swa-shoresh', '--name swa-other')]);
  });

  it('stops at an invalid address before any change, naming its position and not its text', () => {
    for (const bad of ['not-an-email', 'a@b', 'x@@example.com', '@example.com', 'x@.com']) {
      const r = run({ ADMIN_EMAILS: `first@example.com, ${bad} third@example.com` });
      expect(r.status, bad).toBe(1);
      expect(r.stderr, bad).toContain('address 2');
      expect(r.calls, bad).toEqual([]);
      expect(r.output, bad).not.toContain(bad);
      expect(r.output, bad).not.toContain('example.com');
    }
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', ' \n\t ;, '],
  ])('with %s and ADMIN_EMAILS on the site it removes only that setting', (_label, value) => {
    const r = run({ ADMIN_EMAILS: value, STUB_NAMES: 'APP_BASE_URL ADMIN_EMAILS ACS_SENDER_ADDRESS' });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([LIST, DELETE]);
    expect(r.stdout).toContain('No admins');
  });

  it('with none and no ADMIN_EMAILS on the site it changes nothing', () => {
    const r = run({ ADMIN_EMAILS: '', STUB_NAMES: 'APP_BASE_URL ADMIN_EMAILS_OLD' });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([LIST]);
    expect(r.stdout).toContain('No admins');
  });

  it.each([
    ['set', 'owner@example.com'],
    ['list', ''],
    ['delete', ''],
  ])('a failing az %s fails the script with that status and no address in the output', (verb, value) => {
    const r = run({ ADMIN_EMAILS: value, STUB_NAMES: 'ADMIN_EMAILS', STUB_FAIL: verb });
    expect(r.status).toBe(7);
    expect(r.stderr).toContain('Stopped');
    expect(r.output).not.toContain('example.com');
  });

  it('prints no address off GitHub, and only ::add-mask:: lines hold one on GitHub', () => {
    const emails = 'One@Example.com two@example.com';
    const off = run({ ADMIN_EMAILS: emails });
    expect(off.output).not.toMatch(/example\.com|add-mask/);
    const on = run({ ADMIN_EMAILS: emails, GITHUB_ACTIONS: 'true' });
    expect(on.status).toBe(0);
    const lines = on.output.split('\n').filter(Boolean);
    expect(lines.filter((l) => /example\.com/.test(l)).every((l) => l.startsWith('::add-mask::'))).toBe(true);
    expect(lines.filter((l) => l.startsWith('::add-mask::'))).toEqual(['::add-mask::one@example.com', '::add-mask::two@example.com']);
  });

  it('masks an address on GitHub even when another address is invalid, and still stops', () => {
    const r = run({ ADMIN_EMAILS: 'ok@example.com bad', GITHUB_ACTIONS: 'true' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('::add-mask::ok@example.com');
    expect(r.calls).toEqual([]);
  });
});

describe('infra/admin-emails.sh source', () => {
  it('uses the resource group and default site name of infra/setup.bicepparam', () => {
    const value = (name: string) => new RegExp(`^param ${name} = '([^']+)'`, 'm').exec(bicepparam)?.[1];
    expect(script).toContain(`RG="${value('resourceGroupName')}"`);
    expect(script).toContain(`\${SITE_NAME:-${value('siteName')}}`);
  });

  it('has no --query but keys(properties)', () => {
    const queries = [...script.matchAll(/--query\s+("[^"]*"|'[^']*'|\S+)/g)].map((m) => (m[1] as string).replace(/^["']|["']$/g, ''));
    expect(queries).toEqual(['keys(properties)']);
  });
});
