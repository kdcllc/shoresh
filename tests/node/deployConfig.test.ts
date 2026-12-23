import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

/** The value of `param <name> = '<literal>'` in a .bicepparam file. */
function param(file: string, name: string): string {
  const match = new RegExp(`^param ${name} = '([^']+)'`, 'm').exec(read(file));
  if (!match?.[1]) throw new Error(`${file} has no literal param ${name}`);
  return match[1];
}

const workflowDir = '.github/workflows';
const workflows = readdirSync(join(ROOT, workflowDir))
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();

/**
 * Lines of a workflow that read a secret illegally. The only secret allowed is ADMIN_EMAILS, in deploy.yml and
 * admin-access.yml, as a step-level `env:` value (never in `run:`, never at job or workflow level).
 */
function secretProblems(file: string, text: string): string[] {
  const lines = text.split('\n');
  const problems: string[] = [];
  lines.forEach((line, i) => {
    if (!/secrets\.|secrets\s*\[|secrets:\s*inherit/.test(line)) return;
    const allowedFile = file === 'deploy.yml' || file === 'admin-access.yml';
    const exact = /^ {10}ADMIN_EMAILS: \$\{\{ secrets\.ADMIN_EMAILS \}\}\s*$/.test(line);
    const stepEnv = / {8}env:\s*$/.test(lines[i - 1] ?? '') && /^ {6}- name:/.test(lines.slice(0, i).reverse().find((l) => /^ {6}- /.test(l)) ?? '');
    if (!(allowedFile && exact && stepEnv)) problems.push(`${file}:${i + 1}: ${line.trim()}`);
  });
  return problems;
}

describe('Bicep parameter files', () => {
  it.each([
    ['name', 'siteName'],
    ['location', 'location'],
    ['customDomain', 'customDomain'],
  ])('main.bicepparam %s equals setup.bicepparam %s', (mainName, setupName) => {
    expect(param('infra/main.bicepparam', mainName)).toBe(param('infra/setup.bicepparam', setupName));
  });

  it('holds the frozen values', () => {
    expect(param('infra/main.bicepparam', 'name')).toBe('swa-shoresh');
    expect(param('infra/main.bicepparam', 'location')).toBe('eastus2');
    expect(param('infra/main.bicepparam', 'customDomain')).toBe('shoresh.moedim.dev');
  });
});

describe('workflows', () => {
  it('finds the four expected workflows', () => {
    expect(workflows).toEqual(['admin-access.yml', 'ci.yml', 'deploy.yml', 'infra-preview.yml']);
  });

  it.each(['deploy.yml', 'infra-preview.yml'])('%s uses the resource group from setup.bicepparam', (file) => {
    const group = param('infra/setup.bicepparam', 'resourceGroupName');
    const groups = [...read(`${workflowDir}/${file}`).matchAll(/(?:--resource-group|\s-g)[\s=]+(\S+)/g)].map((m) => m[1]);
    expect(groups.length).toBeGreaterThan(0);
    expect(new Set(groups)).toEqual(new Set([group]));
  });

  it.each(workflows)('%s reads no secret but the allowed ADMIN_EMAILS', (file) => {
    expect(secretProblems(file, read(`${workflowDir}/${file}`))).toEqual([]);
  });

  describe('the secret rule', () => {
    const ok = [
      'jobs:',
      '  app:',
      '    steps:',
      '      - name: Apply the admin list',
      '        env:',
      '          ADMIN_EMAILS: ${{ secrets.ADMIN_EMAILS }}',
      '        run: infra/admin-emails.sh',
    ];
    it('accepts the step-level env value in deploy.yml and admin-access.yml only', () => {
      expect(secretProblems('deploy.yml', ok.join('\n'))).toEqual([]);
      expect(secretProblems('admin-access.yml', ok.join('\n'))).toEqual([]);
      expect(secretProblems('ci.yml', ok.join('\n'))).toHaveLength(1);
      expect(secretProblems('infra-preview.yml', ok.join('\n'))).toHaveLength(1);
    });
    it('rejects another secret, the secret inside run:, a job-level env, a mapped name and the secrets context', () => {
      const bad = [
        ok.join('\n').replace('secrets.ADMIN_EMAILS', 'secrets.OTHER'),
        ok.join('\n').replace('run: infra/admin-emails.sh', 'run: echo "${{ secrets.ADMIN_EMAILS }}"'),
        ok.join('\n').replace('ADMIN_EMAILS: ${{', 'TOKEN: ${{'),
        ok.join('\n').replace('        env:\n', '        env:\n          X: ${{ secrets.ADMIN_EMAILS }}\n'),
        ok.join('\n').replace('    steps:', '    env:\n      ADMIN_EMAILS: ${{ secrets.ADMIN_EMAILS }}\n    steps:'),
        ok.join('\n') + '\n        with:\n          t: ${{ secrets[\'X\'] }}',
        ok.join('\n') + '\n    secrets: inherit',
      ];
      for (const text of bad) expect(secretProblems('deploy.yml', text), text).not.toEqual([]);
    });
  });

  it.each(workflows)('%s pins every non-local action to a 40-character SHA', (file) => {
    const refs = [...read(`${workflowDir}/${file}`).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1] as string);
    const remote = refs.filter((ref) => !ref.startsWith('./'));
    for (const ref of remote) expect(ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
    expect(remote.length).toBeGreaterThan(0);
  });
});

describe('admin list in the pipeline', () => {
  const deploy = read(`${workflowDir}/deploy.yml`);
  const access = read(`${workflowDir}/admin-access.yml`);

  it('deploy.yml applies the admin list after the settings check and before the deployment token', () => {
    const check = deploy.indexOf('- name: Check the API settings exist');
    const apply = deploy.indexOf('- name: Apply the admin list');
    const token = deploy.indexOf('- name: Read the deployment token');
    expect(check).toBeGreaterThan(-1);
    expect(apply).toBeGreaterThan(check);
    expect(token).toBeGreaterThan(apply);
    expect(deploy.slice(apply, token)).toMatch(/run: infra\/admin-emails\.sh/);
    expect(deploy.split('\n').slice(0, 8).join('\n')).toMatch(/ADMIN_EMAILS/);
  });

  it('admin-access.yml is a manual, main-only, deploy-serialised run with the deploy identity', () => {
    expect(access).toMatch(/^name: Admin access$/m);
    expect(access).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(access).toMatch(/concurrency:\n {2}group: deploy\n {2}cancel-in-progress: false/);
    expect(access).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(access).toMatch(/if: github\.ref == 'refs\/heads\/main'/);
    expect(access).toMatch(/AZURE_DEPLOY_CLIENT_ID/);
    expect(access).not.toMatch(/AZURE_PLAN_CLIENT_ID/);
    const uses = (text: string) => new Set([...text.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]));
    for (const ref of uses(access)) expect(uses(deploy)).toContain(ref);
  });
});

describe('account service module', () => {
  const bicep = read('infra/modules/account-service.bicep');

  it('creates one private, TLS 1.2, HTTPS-only StorageV2 Standard_LRS account named stshoresh...', () => {
    expect(bicep.match(/Microsoft\.Storage\/storageAccounts@/g)).toHaveLength(1);
    expect(bicep).toMatch(/var storageName = 'stshoresh\$\{uniqueString\(/);
    expect(bicep).toMatch(/kind: 'StorageV2'/);
    expect(bicep).toMatch(/name: 'Standard_LRS'/);
    expect(bicep).toMatch(/minimumTlsVersion: 'TLS1_2'/);
    expect(bicep).toMatch(/supportsHttpsTrafficOnly: true/);
    expect(bicep).toMatch(/allowBlobPublicAccess: false/);
  });

  it('writes the four app settings of the API', () => {
    const block = /name: 'appsettings'[\s\S]*$/.exec(bicep)?.[0] ?? '';
    const keys = [...block.matchAll(/^\s{4}([A-Z_]+):/gm)].map((m) => m[1]);
    expect(keys).toEqual(['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL']);
    expect(block).toMatch(/APP_BASE_URL: 'https:\/\/\$\{customDomain\}'/);
    expect(block).toMatch(/ACS_CONNECTION_STRING: acs\.listKeys\(\)\.primaryConnectionString/);
  });

  it('reads Communication Services from its own resource group and declares no outputs', () => {
    expect(bicep).toMatch(/scope: resourceGroup\(emailResourceGroup\)/);
    expect(bicep).not.toMatch(/^\s*output\s/m);
  });
});

describe('email sender module', () => {
  const bicep = read('infra/modules/email-sender.bicep');

  it('adds only the sender username shoresh to the existing domain', () => {
    const declared = [...bicep.matchAll(/^resource \w+ '([^']+)'( existing)? =/gm)].map((m) => `${m[1]}${m[2] ?? ''}`);
    expect(declared).toEqual([
      'Microsoft.Communication/emailServices@2023-04-01 existing',
      'Microsoft.Communication/emailServices/domains@2023-04-01 existing',
      'Microsoft.Communication/emailServices/domains/senderUsernames@2023-04-01',
    ]);
    expect(bicep).toMatch(/param senderUsername string = 'shoresh'/);
    expect(bicep).toMatch(/param senderDisplayName string = 'Shoresh'/);
  });
});

describe('setup template', () => {
  it('holds the email parameters', () => {
    expect(param('infra/setup.bicepparam', 'emailResourceGroup')).toBe('rg-trip-planner');
    expect(param('infra/setup.bicepparam', 'emailServiceName')).toBe('email-3i2mi47qegi24');
    expect(param('infra/setup.bicepparam', 'communicationServiceName')).toBe('acs-3i2mi47qegi24');
    expect(param('infra/setup.bicepparam', 'emailDomain')).toBe('moedim.dev');
  });

  it('runs both modules, the account service after the custom domain and the sender', () => {
    const bicep = read('infra/setup.bicep');
    expect(bicep).toMatch(/module emailSender 'modules\/email-sender\.bicep'/);
    expect(bicep).toMatch(/module accountService 'modules\/account-service\.bicep'/);
    const dependsOn = /module accountService[\s\S]*?dependsOn: \[([\s\S]*?)\]/.exec(bicep)?.[1] ?? '';
    expect(dependsOn).toMatch(/siteDomain/);
    expect(dependsOn).toMatch(/emailSender/);
  });

  it('leaves main.bicep free of the settings, so a deploy from GitHub never touches them', () => {
    const main = read('infra/main.bicep');
    expect(main).not.toMatch(/appsettings|Communication|Storage/i);
  });
});

describe('staticwebapp.config.json', () => {
  const config = JSON.parse(read('public/staticwebapp.config.json')) as {
    platform: { apiRuntime: string };
    navigationFallback: { rewrite: string; exclude: string[] };
    routes: { route: string }[];
    globalHeaders: Record<string, string>;
  };

  it('runs the API on Node 22 and keeps /api/* out of the navigation fallback', () => {
    expect(config.platform.apiRuntime).toBe('node:22');
    expect(config.navigationFallback.exclude).toContain('/api/*');
    expect(config.navigationFallback.rewrite).toBe('/index.html');
  });

  it('keeps the existing routes and headers', () => {
    expect(config.routes.map((r) => r.route)).toEqual(['/sw.js', '/index.html', '/manifest.webmanifest', '/assets/*']);
    expect(config.globalHeaders['Content-Security-Policy']).toBe(
      "default-src 'self'; img-src 'self' data: blob: https://*.clarity.ms https://c.bing.com; style-src 'self' 'unsafe-inline'; script-src 'self' https://*.clarity.ms; font-src 'self'; connect-src 'self' https://*.clarity.ms https://c.bing.com; manifest-src 'self'; worker-src 'self'",
    );
  });
});

describe('API in the pipeline', () => {
  const ci = read(`${workflowDir}/ci.yml`);
  const deploy = read(`${workflowDir}/deploy.yml`);

  it('ci.yml builds the API and uploads api/deploy as "api" outside pull requests, kept one day', () => {
    expect(ci).toMatch(/run: npm run build:api/);
    const step = /- name: Upload the API\n([\s\S]*?)(?=\n\s*- name:|$)/.exec(ci)?.[1] ?? '';
    expect(step).toMatch(/if: github\.event_name != 'pull_request'/);
    expect(step).toMatch(/name: api\n/);
    expect(step).toMatch(/path: api\/deploy\n/);
    expect(step).toMatch(/retention-days: 1/);
    expect(ci).toMatch(/name: dist\n\s+path: dist/);
  });

  it('deploy.yml downloads both artifacts', () => {
    expect(deploy).toMatch(/name: dist\n\s+path: dist/);
    expect(deploy).toMatch(/name: api\n\s+path: api\/deploy/);
  });

  it('deploy.yml checks the setting names before it uploads, and names infra/setup.sh when one is missing', () => {
    const check = deploy.indexOf('az staticwebapp appsettings list');
    const upload = deploy.indexOf('action: upload');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(upload);
    for (const name of ['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL']) {
      expect(deploy).toContain(name);
    }
    expect(deploy).toMatch(/::error::[^\n]*infra\/setup\.sh/);
  });

  it('the settings gate passes with all four names and fails naming each missing one', () => {
    const lines = deploy.split('\n');
    const start = lines.findIndex((l) => l.includes('- name: Check the API settings exist'));
    expect(start).toBeGreaterThan(-1);
    const runAt = lines.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
    const body: string[] = [];
    for (const line of lines.slice(runAt + 1)) {
      if (line.trim() !== '' && !line.startsWith('          ')) break;
      body.push(line.slice(10));
    }
    const names = ['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL'];
    const gate = (present: string[]) =>
      spawnSync('bash', ['-c', `az() { printf '%s\\n' $STUB_NAMES; }\n${body.join('\n')}`], {
        encoding: 'utf8',
        env: { ...process.env, SITE_NAME: 'swa-shoresh', STUB_NAMES: present.join(' ') },
      });
    const ok = gate([...names, 'OTHER_SETTING']);
    expect(ok.status).toBe(0);
    for (const missing of names) {
      const r = gate(names.filter((n) => n !== missing));
      expect(r.status).toBe(1);
      const out = r.stdout + r.stderr;
      expect(out).toContain(missing);
      expect(out).toContain('infra/setup.sh');
    }
    expect(gate([]).status).toBe(1);
  });

  it('deploy.yml uploads the prebuilt API without building it', () => {
    expect(deploy).toMatch(/api_location: api\/deploy/);
    expect(deploy).toMatch(/skip_api_build: true/);
  });

  it('only the check workflow stays at contents: read; the others add id-token: write', () => {
    for (const file of workflows) {
      const text = read(`${workflowDir}/${file}`);
      const grants = new Set([...text.matchAll(/^\s+(contents|id-token|actions|packages|pull-requests|checks|statuses|issues|deployments|security-events):\s*(\S+)/gm)].map((m) => `${m[1]}: ${m[2]}`));
      expect([...grants].sort()).toEqual(file === 'ci.yml' ? ['contents: read'] : ['contents: read', 'id-token: write']);
    }
  });
});

describe('no key is exposed', () => {
  const queries = (text: string): string[] => [...text.matchAll(/--query\s+("[^"]*"|'[^']*'|\S+)/g)].map((m) => (m[1] as string).replace(/^["']|["']$/g, ''));

  it('account-service.bicep has no output and the setup template outputs no setting', () => {
    expect(read('infra/modules/account-service.bicep')).not.toMatch(/^\s*output\s/m);
    expect(read('infra/modules/email-sender.bicep')).not.toMatch(/^\s*output\s/m);
    expect(read('infra/setup.bicep')).not.toMatch(/^output .*(accountService|emailSender)/m);
  });

  it('no workflow --query returns setting values', () => {
    for (const file of workflows) {
      const text = read(`${workflowDir}/${file}`);
      const appSettingsQueries = [...text.matchAll(/appsettings[^\n]*?--query\s+("[^"]*"|'[^']*'|\S+)/g)].map((m) => (m[1] as string).replace(/^["']|["']$/g, ''));
      expect(appSettingsQueries).toHaveLength([...text.matchAll(/az staticwebapp appsettings list/g)].length);
      for (const q of appSettingsQueries) expect(q).toBe('keys(properties)');
      for (const q of queries(text)) expect(q).not.toMatch(/properties\.(?!outputs$|apiKey$)|properties$|ConnectionString|listKeys|primaryKey/i);
    }
  });

  it('setup.sh never reads a key or connection string', () => {
    const sh = read('infra/setup.sh');
    expect(sh).not.toMatch(/listKeys|secrets list|ConnectionString|primaryKey|apiKey/);
    expect(sh).not.toMatch(/gh api [^\n]*(ACS_|TABLES_)/);
  });
});

describe('infra/setup.sh with stub az and gh', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'setup-sh-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const DOMAIN_ID = '/subscriptions/s1/resourceGroups/rg-trip-planner/providers/Microsoft.Communication/emailServices/email-3i2mi47qegi24/domains/moedim.dev';
  const OTHER_ID = DOMAIN_ID.replace('moedim.dev', 'other.dev');

  // The stub applies --query to the real JSON shape that az returns. A path the stub cannot evaluate fails
  // loudly, so a wrong key (such as cnameRecord for CNAMERecord) can never silently give an empty answer.
  const AZ = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.STUB_LOG, 'az ' + args.join(' ') + '\\n');
const scenario = JSON.parse(readFileSync(process.env.STUB_SCENARIO, 'utf8'));
const has = (...words) => words.every((w, i) => args[i] === w);
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const query = flag('--query');
let doc;
if (has('account', 'show')) doc = { name: 'Test subscription', id: 's1', tenantId: 't1' };
else if (has('network', 'dns', 'zone', 'show')) doc = {};
else if (has('extension', 'show')) { if (scenario.extension === false) process.exit(1); doc = { name: 'communication' }; }
else if (has('staticwebapp', 'show')) doc = { defaultHostname: scenario.host };
else if (has('network', 'dns', 'record-set', 'cname', 'list')) {
  // The real shape: the target is under CNAMERecord (capital C), not cnameRecord.
  doc = scenario.cname ? [{ name: 'other', CNAMERecord: { cname: 'x.example.net.' } }, { name: 'shoresh', CNAMERecord: { cname: scenario.cname } }] : [{ name: 'other', CNAMERecord: { cname: 'x.example.net.' } }];
}
else if (has('communication', 'email', 'domain', 'show')) {
  if (scenario.domain === null) { console.error('ERROR: (ResourceNotFound) The domain was not found.'); process.exit(3); }
  doc = { id: scenario.domainId ?? ${JSON.stringify(DOMAIN_ID)}, verificationStates: { Domain: { status: scenario.domainStatus }, SPF: { status: 'Verified' } } };
} else if (has('communication', 'show')) {
  if (scenario.acs === null) { console.error('ERROR: (ResourceNotFound) not found.'); process.exit(3); }
  doc = { name: 'acs', linkedDomains: scenario.linked };
} else if (has('deployment', 'sub', 'what-if')) { console.log('stub what-if output'); process.exit(0); }
else if (has('deployment', 'sub', 'create')) doc = { properties: { outputs: { deployClientId: { value: 'deploy-id' }, planClientId: { value: 'plan-id' } } } };
else { console.error('stub az: unexpected command ' + args.join(' ')); process.exit(9); }

function evaluate(value, path) {
  return path.split('.').reduce((v, key) => {
    if (v === null || typeof v !== 'object' || !(key in v)) return null;
    return v[key];
  }, value);
}
if (query === undefined) process.exit(0);
const filter = /^\\[\\?name=='([^']+)'\\]\\.\\[(.*)\\] \\| \\[\\]$/.exec(query);
const multi = /^\\[([A-Za-z.]+(?:, [A-Za-z.]+)+)\\]$/.exec(query);
if (filter) {
  for (const item of doc.filter((i) => i.name === filter[1])) {
    for (const alt of filter[2].split(' || ')) {
      if (alt.startsWith("'")) { console.log(alt.slice(1, -1)); break; }
      const v = evaluate(item, alt);
      if (v !== null) { console.log(v); break; }
    }
  }
  process.exit(0);
}
if (multi) { for (const path of multi[1].split(', ')) console.log(evaluate(doc, path) ?? 'None'); process.exit(0); }
if (!/^[A-Za-z]+(\\.[A-Za-z]+)*$/.test(query)) { console.error('stub az: unsupported query ' + query); process.exit(9); }
const out = evaluate(doc, query);
if (Array.isArray(out)) for (const item of out) console.log(item);
else console.log(out === null ? 'None' : out);
`;
  const GH = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.STUB_LOG, 'gh ' + args.join(' ') + '\\n');
if (args[0] === 'api' && args[3] && /dispatches$/.test(args[3]) && process.env.STUB_DISPATCH_FAIL) process.exit(1);
if (args[0] === 'api' && args[1].includes('actions/variables/')) process.exit(1); // not set yet
if (args[0] === 'api' && /customization\\/sub/.test(args[1])) console.log('repo:owner@1/name@2');
`;
  const bin = join(tmp, 'bin');
  let created = false;
  function run(scenario: object, args: string[] = ['--what-if'], extraEnv: Record<string, string> = {}) {
    if (!created) {
      mkdirSync(bin);
      writeFileSync(join(bin, 'az'), AZ);
      writeFileSync(join(bin, 'gh'), GH);
      chmodSync(join(bin, 'az'), 0o755);
      chmodSync(join(bin, 'gh'), 0o755);
      created = true;
    }
    const log = join(tmp, `log-${Math.random().toString(36).slice(2)}.txt`);
    const scenarioFile = join(tmp, `scenario-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(log, '');
    writeFileSync(scenarioFile, JSON.stringify(scenario));
    const r = spawnSync('bash', [join(ROOT, 'infra/setup.sh'), ...args], {
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, STUB_LOG: log, STUB_SCENARIO: scenarioFile, ...extraEnv },
    });
    return { ...r, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
  }
  const DISPATCH = 'gh api --method POST repos/{owner}/{repo}/actions/workflows/admin-access.yml/dispatches -f ref=main';
  const changesNothing = (calls: string[]) => {
    expect(calls.filter((c) => /^az deployment sub create/.test(c))).toEqual([]);
    expect(calls.filter((c) => /^gh api --method/.test(c))).toEqual([]);
  };

  it('stops before anything else when the communication extension is missing', () => {
    const r = run({ extension: false, domainStatus: 'Verified', linked: [DOMAIN_ID] }, ['--what-if']);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Stopped: the Azure CLI extension 'communication' is missing\. Run: az extension add --name communication/);
    expect(r.calls.filter((c) => c.startsWith('az communication') || c.startsWith('az deployment'))).toEqual([]);
    changesNothing(r.calls);
  });

  it('a full run deploys once, writes exactly the four AZURE_ variables, then starts Admin access once and prints no key', () => {
    const r = run({ domainStatus: 'Verified', linked: [DOMAIN_ID] }, []);
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([expect.stringMatching(/^az deployment sub create /)]);
    const writes = r.calls.filter((c) => /^gh api --method/.test(c));
    expect(writes).toEqual([
      'gh api --method POST repos/{owner}/{repo}/actions/variables -f name=AZURE_TENANT_ID -f value=t1',
      'gh api --method POST repos/{owner}/{repo}/actions/variables -f name=AZURE_SUBSCRIPTION_ID -f value=s1',
      'gh api --method POST repos/{owner}/{repo}/actions/variables -f name=AZURE_DEPLOY_CLIENT_ID -f value=deploy-id',
      'gh api --method POST repos/{owner}/{repo}/actions/variables -f name=AZURE_PLAN_CLIENT_ID -f value=plan-id',
      DISPATCH,
    ]);
    expect(r.stdout).toContain('Started the "Admin access" workflow');
    expect(r.stdout + r.stderr).not.toMatch(/AccountKey|connection string|apiKey/i);
  });

  it('still exits 0 when starting Admin access fails, and says the next deploy or a manual run applies the list', () => {
    const r = run({ domainStatus: 'Verified', linked: [DOMAIN_ID] }, [], { STUB_DISPATCH_FAIL: '1' });
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.includes('dispatches'))).toEqual([DISPATCH]);
    expect(r.stderr).toMatch(/Could not start the "Admin access" workflow\. The next deploy, or running "Admin access" by hand, applies the admin list/);
    expect(r.stdout).toContain('Done. Site:');
  });

  it('never starts Admin access with --what-if, nor after an early stop', () => {
    const stops: [object, string[]][] = [
      [{ domainStatus: 'Verified', linked: [DOMAIN_ID] }, ['--what-if']],
      [{ extension: false, domainStatus: 'Verified', linked: [DOMAIN_ID] }, []],
      [{ domain: null, domainStatus: 'Verified', linked: [DOMAIN_ID] }, []],
      [{ domainStatus: 'NotStarted', linked: [DOMAIN_ID] }, []],
      [{ domainStatus: 'Verified', linked: [OTHER_ID] }, []],
      [{ domainStatus: 'Verified', acs: null }, []],
      [{ domainStatus: 'Verified', linked: [DOMAIN_ID], cname: 'elsewhere.example.net.', host: 'happy-site.azurestaticapps.net' }, []],
    ];
    for (const [scenario, args] of stops) {
      const r = run(scenario, args);
      expect(r.calls.filter((c) => c.includes('dispatches') || c.includes('admin-access')), JSON.stringify([scenario, args])).toEqual([]);
    }
  });

  it('accepts an existing CNAME that points at the site (real CNAMERecord shape)', () => {
    const r = run({ domainStatus: 'Verified', linked: [DOMAIN_ID], cname: 'happy-site.azurestaticapps.net.', host: 'happy-site.azurestaticapps.net' }, []);
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('az staticwebapp show'))).toHaveLength(1);
    expect(r.calls.filter((c) => /^az deployment sub create/.test(c))).toHaveLength(1);
  });

  it('stops when an existing CNAME points somewhere else', () => {
    const r = run({ domainStatus: 'Verified', linked: [DOMAIN_ID], cname: 'elsewhere.example.net.', host: 'happy-site.azurestaticapps.net' }, []);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/a CNAME shoresh\.moedim\.dev already exists and points to elsewhere\.example\.net/);
    changesNothing(r.calls);
  });

  it('has valid bash syntax', () => {
    const r = spawnSync('bash', ['-n', join(ROOT, 'infra/setup.sh')], { encoding: 'utf8' });
    expect(r.status).toBe(0);
  });

  it('stops before any deployment when the email domain is missing', () => {
    for (const args of [['--what-if'], []]) {
      const r = run({ domain: null, domainStatus: 'Verified', linked: [DOMAIN_ID] }, args);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/Stopped: email domain moedim\.dev .*is not in this subscription/);
      expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([]);
      changesNothing(r.calls);
    }
  });

  it('stops when the email domain is not verified', () => {
    const r = run({ domainStatus: 'NotStarted', linked: [DOMAIN_ID] }, []);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Stopped: email domain moedim\.dev is not verified \(its domain status is 'NotStarted'\)/);
    expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([]);
    changesNothing(r.calls);
  });

  it('stops when the domain is not linked to the Communication Services resource', () => {
    const r = run({ domainStatus: 'Verified', linked: [OTHER_ID] }, []);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Stopped: email domain moedim\.dev is not linked to acs-3i2mi47qegi24/);
    expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([]);
  });

  it('stops when the Communication Services resource is missing', () => {
    const r = run({ domainStatus: 'Verified', acs: null }, []);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Stopped: Communication Services resource acs-3i2mi47qegi24/);
    expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([]);
  });

  it('reads the real JSON shape: a linked list without the domain stops, even when empty or null', () => {
    for (const linked of [[], null]) {
      const r = run({ domainStatus: 'Verified', linked }, ['--what-if']);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/is not linked/);
    }
  });

  it('with --what-if and a verified, linked domain (id in other letter case) only previews', () => {
    const r = run({ domainStatus: 'Verified', linked: [DOMAIN_ID.toUpperCase()] }, ['--what-if']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Preview only');
    expect(r.calls.filter((c) => c.startsWith('az deployment'))).toEqual([expect.stringMatching(/^az deployment sub what-if /)]);
    changesNothing(r.calls);
    expect(r.stdout + r.stderr).not.toMatch(/AccountKey|connection string/i);
  });
});
