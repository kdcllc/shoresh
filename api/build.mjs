// Builds the slim Functions deploy package into api/deploy: every function is bundled with its
// dependencies, so the package needs no node_modules. Output is git-ignored.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = resolve(dirname(fileURLToPath(import.meta.url)));
const deploy = join(api, 'deploy');
const functionsDir = join(api, 'src', 'functions');

// A developer's local settings live in api/deploy; keep them across the rebuild, and put them back
// before bundling so a failed build keeps them too. CI has none, and the file is never deployed.
const settingsFile = join(deploy, 'local.settings.json');
const settings = existsSync(settingsFile) ? readFileSync(settingsFile) : null;

rmSync(deploy, { recursive: true, force: true });
mkdirSync(deploy, { recursive: true });
if (settings !== null) writeFileSync(settingsFile, settings);

const entryPoints = readdirSync(functionsDir)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => join(functionsDir, file));

await build({
  entryPoints,
  outdir: join(deploy, 'dist', 'functions'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['@azure/functions-core'],
  define: { 'process.env.APP_BUILD': JSON.stringify(process.env.GITHUB_SHA || 'dev') },
  logLevel: 'info',
});

cpSync(join(api, 'host.json'), join(deploy, 'host.json'));
writeFileSync(
  join(deploy, 'package.json'),
  JSON.stringify({ name: 'shoresh-api', version: '1.0.0', private: true, main: 'dist/functions/*.js', engines: { node: '>=22' } }, null, 2) + '\n',
);
console.log(`Deploy package ready in ${deploy}`);
