/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VitePWA, type VitePWAOptions } from 'vite-plugin-pwa';

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string };

/** `__APP_VERSION__` and `__APP_BUILD__` (the first 7 characters of GITHUB_SHA, else "dev"). */
export function appDefines(env: Record<string, string | undefined>): Record<string, string> {
  const sha = (env.GITHUB_SHA ?? '').trim().slice(0, 7);
  return {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(sha === '' ? 'dev' : sha),
  };
}

// The page registers /sw.js itself (src/state/appUpdate.ts), so the plugin injects nothing.
export const pwaOptions: Partial<VitePWAOptions> = {
  registerType: 'autoUpdate',
  injectRegister: null,
  includeAssets: ['icons/icon.svg'],
  manifest: {
    name: 'Shoresh: Hebrew words, roots and stories',
    short_name: 'Shoresh',
    description: 'Review your Hebrew vocabulary, explore word roots and read stories made from the words you know.',
    lang: 'en',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    categories: ['education'],
    background_color: '#f5eee1',
    theme_color: '#f5eee1',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
    navigateFallback: '/index.html',
    // The API is never answered by the page fallback (and nothing caches it at run time).
    navigateFallbackDenylist: [/^\/api\//],
    // The Azure Static Web Apps hosting config is served by the host, never precached.
    globIgnores: ['staticwebapp.config.json'],
  },
};

export default defineConfig({
  define: appDefines(process.env),
  build: {
    // Fonts are always files: the Content-Security-Policy has font-src 'self' and no data:.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
  },
  server: {
    proxy: { '/api': 'http://localhost:7071' },
  },
  plugins: [
    react(),
    VitePWA(pwaOptions),
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}', 'api/src/**/*.test.ts'],
  },
});
