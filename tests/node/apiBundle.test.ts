import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// api/build.mjs bundles every function with its dependencies into api/deploy. It is run here from a
// private copy of the API sources (the real api/deploy may hold a developer's own local settings),
// with the repository's node_modules linked in, so the script that ships is the script under test.

const ROOT = resolve(__dirname, '../..');
const FUNCTIONS = ['account', 'auth', 'health', 'manage', 'pealim', 'sync'];

let work = '';
let deploy = '';
let build: { status: number | null; output: string };

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
}

/** A private copy of the API sources with the repository's node_modules linked in. */
function makeWork(): string {
  const dir = mkdtempSync(join(tmpdir(), 'shoresh-bundle-'));
  mkdirSync(join(dir, 'api'));
  for (const name of ['build.mjs', 'host.json', 'src']) cpSync(join(ROOT, 'api', name), join(dir, 'api', name), { recursive: true });
  // The API reads the shared types and the Pealim page parser from src/domain.
  mkdirSync(join(dir, 'src'));
  cpSync(join(ROOT, 'src', 'domain'), join(dir, 'src', 'domain'), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}

function runBuild(dir: string): { status: number | null; output: string } {
  const run = spawnSync(process.execPath, [join(dir, 'api', 'build.mjs')], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_SHA: '' } });
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

beforeAll(() => {
  work = makeWork();
  build = runBuild(work);
  deploy = join(work, 'api', 'deploy');
}, 60_000);

afterAll(() => {
  if (work !== '') rmSync(work, { recursive: true, force: true });
});

describe('the API deploy bundle built by api/build.mjs', () => {
  it('builds without an error', () => {
    expect(build.output).not.toMatch(/error/i);
    expect(build.status).toBe(0);
  });

  it.each(FUNCTIONS)('has the bundled file for the %s function', (name) => {
    const file = join(deploy, 'dist', 'functions', `${name}.js`);
    expect(existsSync(file)).toBe(true);
    // A real bundle: its own code and the libraries it needs are inside, so the package needs no node_modules.
    expect(readFileSync(file, 'utf8').length).toBeGreaterThan(1000);
    expect(readFileSync(file, 'utf8')).not.toMatch(/require\(["']@azure\/functions["']\)/);
  });

  it('holds exactly one bundled file for each function source file, and nothing else in dist', () => {
    const sources = readdirSync(join(ROOT, 'api', 'src', 'functions'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .map((file) => file.replace(/\.ts$/, '.js'))
      .sort();
    expect(sources).toEqual(FUNCTIONS.map((name) => `${name}.js`).sort());
    expect(filesUnder(join(deploy, 'dist')).sort()).toEqual(sources.map((file) => join('functions', file)));
  });

  it('writes the host settings and a package.json that loads every bundled function', () => {
    expect(existsSync(join(deploy, 'host.json'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(deploy, 'package.json'), 'utf8')) as { main: string };
    expect(pkg.main).toBe('dist/functions/*.js');
  });

  it('puts the real table store in the bundle and the memory store in no bundled file', () => {
    const files = filesUnder(deploy).filter((file) => file.endsWith('.js'));
    expect(files).toHaveLength(FUNCTIONS.length);
    const texts = files.map((file) => readFileSync(join(deploy, file), 'utf8'));
    // Precondition: the check can see the real store, so "not found" means something.
    expect(texts.some((text) => text.includes('createTableStore'))).toBe(true);
    for (const [index, text] of texts.entries()) {
      expect(text, files[index]).not.toContain('MemoryStore');
      // Its etag format, which only the memory store makes, in case a build renames the class.
      expect(text, files[index]).not.toContain('W/"${this.counter}"');
    }
  });
});

describe('a rebuild of the API deploy folder', () => {
  const dirs: string[] = [];
  const fresh = (): string => {
    const dir = makeWork();
    dirs.push(dir);
    return dir;
  };

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps an existing local.settings.json byte-identical and removes any other stale file', () => {
    const dir = fresh();
    const target = join(dir, 'api', 'deploy');
    mkdirSync(target, { recursive: true });
    const settings = Buffer.from('{\r\n  "IsEncrypted": false,\n  "Values": { "MARKER": "kept ש" }\n}  ');
    writeFileSync(join(target, 'local.settings.json'), settings);
    writeFileSync(join(target, 'stale.txt'), 'old');
    const run = runBuild(dir);
    expect(run.status, run.output).toBe(0);
    expect(readFileSync(join(target, 'local.settings.json')).equals(settings)).toBe(true);
    expect(existsSync(join(target, 'stale.txt'))).toBe(false);
    expect(existsSync(join(target, 'dist', 'functions', 'health.js'))).toBe(true);
  }, 60_000);

  it('keeps local.settings.json when the build fails on a broken API source', () => {
    const dir = fresh();
    const target = join(dir, 'api', 'deploy');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'local.settings.json'), '{"Values":{"MARKER":"still here"}}');
    writeFileSync(join(target, 'stale.txt'), 'old');
    appendFileSync(join(dir, 'api', 'src', 'functions', 'health.ts'), '\nexport const = ;\n');
    const run = runBuild(dir);
    expect(run.status).not.toBe(0);
    expect(readFileSync(join(target, 'local.settings.json'), 'utf8')).toBe('{"Values":{"MARKER":"still here"}}');
    expect(existsSync(join(target, 'stale.txt'))).toBe(false);
  }, 60_000);

  it('produces no local.settings.json in a folder that never had one', () => {
    const dir = fresh();
    const run = runBuild(dir);
    expect(run.status, run.output).toBe(0);
    expect(existsSync(join(dir, 'api', 'deploy', 'local.settings.json'))).toBe(false);
    expect(existsSync(join(dir, 'api', 'deploy', 'host.json'))).toBe(true);
  }, 60_000);
});
