/** Harness selection for init and update: explicit `--harnesses`, else saved metadata. */

import { Harness, SUPPORTED_HARNESSES } from './types';

const isSupported = (harness: string): harness is Harness =>
  SUPPORTED_HARNESSES.includes(harness as Harness);

export interface ResolveInitHarnessesInput {
  /** Raw `--harnesses` value. `undefined` (flag absent) differs from `''`. */
  explicit?: string;
  saved?: Harness[];
}

export function parseHarnesses(value: string): Harness[] {
  if (!value.trim()) {
    throw new Error('Harnesses parameter cannot be empty');
  }

  const harnesses = value
    .split(',')
    .map(a => a.trim().toLowerCase())
    .filter(a => a.length > 0);

  const invalidHarnesses = harnesses.filter(harness => !isSupported(harness));
  if (invalidHarnesses.length > 0) {
    throw new Error(
      `Invalid harness(es): ${invalidHarnesses.join(', ')}. Valid options are: ${SUPPORTED_HARNESSES.join(', ')}`
    );
  }

  return Array.from(new Set(harnesses)) as Harness[];
}

export function validateHarnesses(harnesses: Harness[]): void {
  if (harnesses.length === 0) {
    throw new Error('At least one harness must be specified');
  }
  const invalid = harnesses.find(harness => !isSupported(harness));
  if (invalid !== undefined) {
    throw new Error(
      `Invalid harness: ${invalid}. Supported harnesses: ${SUPPORTED_HARNESSES.join(', ')}`
    );
  }
}

/** A persisted harness list, or `undefined` when it is empty or invalid. */
export function normalizeSavedHarnesses(saved: unknown): Harness[] | undefined {
  if (!Array.isArray(saved) || saved.length === 0) return undefined;
  const harnesses = saved.map(entry => String(entry).trim().toLowerCase());
  return harnesses.every(isSupported) ? Array.from(new Set(harnesses)) : undefined;
}

export function resolveInitHarnesses(input: ResolveInitHarnessesInput): { harnesses: Harness[] } {
  if (input.explicit !== undefined) {
    const harnesses = parseHarnesses(input.explicit);
    validateHarnesses(harnesses);
    return { harnesses };
  }

  const saved = normalizeSavedHarnesses(input.saved);
  if (saved) return { harnesses: saved };

  throw new Error(
    'Missing harness selection. Specify --harnesses <claude,codex,cursor,gemini,copilot,opencode>.'
  );
}
