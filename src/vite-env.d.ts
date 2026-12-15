/// <reference types="vite/client" />

/** The version in package.json, set by the build (vite.config.ts). */
declare const __APP_VERSION__: string;
/** The first 7 characters of GITHUB_SHA at build time, or "dev". */
declare const __APP_BUILD__: string;
