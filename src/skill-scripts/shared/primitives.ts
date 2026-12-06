import * as fs from 'fs';
import { SUPPORTED_HARNESSES } from '../../types';

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A plain mapping only: rejects arrays and class instances such as YAML timestamps (`Date`). */
export const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!isObjectRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

export const readTextOrNull = (filePath: string): string | null => {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
};

/** Print one JSON line and exit. A declaration, so the `never` return narrows at call sites. */
export function emitJsonLine(result: object, exitCode: number): never {
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(exitCode);
}

/** Throw at module load when a per-harness registry drifts from SUPPORTED_HARNESSES. */
export const assertCoversHarnesses = (registry: object, name: string): void => {
  const keys = Object.keys(registry).sort();
  if (keys.join('\0') !== [...SUPPORTED_HARNESSES].sort().join('\0')) {
    throw new Error(`${name} registry does not cover SUPPORTED_HARNESSES exactly.`);
  }
};

export const unknownKeys = (record: object, allowed: readonly string[]): string[] =>
  Object.keys(record).filter(key => !allowed.includes(key));
