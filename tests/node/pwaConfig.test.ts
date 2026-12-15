import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appDefines, pwaOptions } from '../../vite.config';

const ROOT = resolve(__dirname, '../..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };

describe('PWA plugin options', () => {
  it('updates by itself and injects no registration of its own', () => {
    expect(pwaOptions.registerType).toBe('autoUpdate');
    expect(pwaOptions.injectRegister).toBeNull();
  });

  it('never answers /api/ from the page fallback', () => {
    const deny = pwaOptions.workbox?.navigateFallbackDenylist ?? [];
    expect(pwaOptions.workbox?.navigateFallback).toBe('/index.html');
    expect(deny.some((re) => re.test('/api/pealim'))).toBe(true);
    expect(deny.some((re) => re.test('/words'))).toBe(false);
    expect(pwaOptions.workbox?.runtimeCaching).toBeUndefined();
  });

  it('keeps the manifest it had', () => {
    expect(pwaOptions.manifest).toMatchObject({ short_name: 'Shoresh', start_url: '/', display: 'standalone' });
  });
});

describe('build-time version', () => {
  it('uses the version in package.json and the first 7 characters of GITHUB_SHA', () => {
    expect(appDefines({ GITHUB_SHA: 'abc1234def5678' })).toEqual({
      __APP_VERSION__: JSON.stringify(pkg.version),
      __APP_BUILD__: '"abc1234"',
    });
  });

  it('is "dev" without a GITHUB_SHA', () => {
    expect(appDefines({}).__APP_BUILD__).toBe('"dev"');
    expect(appDefines({ GITHUB_SHA: '' }).__APP_BUILD__).toBe('"dev"');
  });
});
