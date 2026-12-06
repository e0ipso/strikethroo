// No React here, so Vitest can test it in the `node` environment.

export const RAIL_STORAGE_KEY = 'strikethroo-rail-collapsed';

/** Only the literal `'1'` means collapsed. */
export function parseCollapsed(raw: string | null): boolean {
  return raw === '1';
}

export function readStoredCollapsed(): boolean {
  try {
    return parseCollapsed(globalThis.localStorage?.getItem(RAIL_STORAGE_KEY) ?? null);
  } catch {
    return false;
  }
}

export function persistCollapsed(collapsed: boolean): void {
  try {
    globalThis.localStorage?.setItem(RAIL_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    /* ignore */
  }
}
