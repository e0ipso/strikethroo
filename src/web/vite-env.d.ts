/// <reference types="vite/client" />

/** Injected by Vite `define` (see vite.config.mts). */
declare const __APP_VERSION__: string;

/** Parsed at build time by @modyfi/vite-plugin-yaml. */
declare module '*.yaml' {
  const data: Record<string, unknown>;
  export default data;
}
