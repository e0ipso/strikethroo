// No React here, so Vitest can test it in the `node` environment.

export type Theme = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'strikethroo-theme';

const THEMES: readonly Theme[] = ['light', 'dark', 'system'];

/** Unknown or corrupt values fall back to `system`. */
export function parseTheme(raw: string | null): Theme {
  return raw && (THEMES as readonly string[]).includes(raw) ? (raw as Theme) : 'system';
}

export function resolveTheme(pref: Theme, prefersDark: boolean): 'light' | 'dark' {
  if (pref === 'system') return prefersDark ? 'dark' : 'light';
  return pref;
}

export function readStoredTheme(): Theme {
  try {
    return parseTheme(globalThis.localStorage?.getItem(THEME_STORAGE_KEY) ?? null);
  } catch {
    return 'system';
  }
}

export function persistTheme(t: Theme): void {
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, t);
  } catch {
    /* ignore */
  }
}

export function prefersDark(): boolean {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function applyTheme(effective: 'light' | 'dark'): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.classList.toggle('dark', effective === 'dark');
}

export function subscribeSystem(onChange: () => void): () => void {
  const mql = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  if (!mql) return () => {};
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
