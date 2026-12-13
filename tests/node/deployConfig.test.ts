import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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
  it('finds the three expected workflows', () => {
    expect(workflows).toEqual(['ci.yml', 'deploy.yml', 'infra-preview.yml']);
  });

  it.each(['deploy.yml', 'infra-preview.yml'])('%s uses the resource group from setup.bicepparam', (file) => {
    const group = param('infra/setup.bicepparam', 'resourceGroupName');
    const groups = [...read(`${workflowDir}/${file}`).matchAll(/(?:--resource-group|\s-g)[\s=]+(\S+)/g)].map((m) => m[1]);
    expect(groups.length).toBeGreaterThan(0);
    expect(new Set(groups)).toEqual(new Set([group]));
  });

  it.each(workflows)('%s never reads a secret', (file) => {
    expect(read(`${workflowDir}/${file}`)).not.toMatch(/secrets\.|secrets\s*\[|secrets:\s*inherit/);
  });

  it.each(workflows)('%s pins every non-local action to a 40-character SHA', (file) => {
    const refs = [...read(`${workflowDir}/${file}`).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1] as string);
    const remote = refs.filter((ref) => !ref.startsWith('./'));
    for (const ref of remote) expect(ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
    expect(remote.length).toBeGreaterThan(0);
  });
});
