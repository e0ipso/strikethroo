/** Compares workspace files with the baseline hashes in `.init-metadata.json`. */

import * as fs from 'fs-extra';
import * as path from 'path';
import { FileConflict } from './types';
import { calculateFileHash } from './metadata';

/** Sorted absolute paths of the regular files below `dir`; links are skipped. */
export async function listFiles(dir: string): Promise<string[]> {
  if (!(await fs.pathExists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath, entry.name))
    .sort();
}

/** Sorted paths of the files under `<rootDir>/config/`, relative to `rootDir`. */
export async function getConfigFiles(rootDir: string): Promise<string[]> {
  const files = await listFiles(path.join(rootDir, 'config'));
  return files.map(file => path.relative(rootDir, file));
}

/** `FileConflict.originalHash` when untracked; the prompt words such a file differently. */
export const NO_RECORDED_BASELINE = '';

export type RefreshKind = 'installed' | 'refreshed' | 'kept' | 'overwritten' | 'unchanged';

/** The hashes a refresh compares for one incoming file; `undefined` means absent. */
export interface RefreshState {
  currentHash: string | undefined;
  incomingHash: string;
  recordedHash: string | undefined;
  /**
   * Set for a profile-supplied file on a refresh that does not re-import the
   * profile: a baseline match then means "the profile's file", not "an
   * unedited default", so it is not replaced silently.
   */
  protectedBaseline?: boolean;
}

/** An existing, differing destination needs a decision unless it still matches an unprotected baseline. */
export function needsDecision(state: RefreshState): boolean {
  const { currentHash, incomingHash, recordedHash } = state;
  if (currentHash === undefined || currentHash === incomingHash) return false;
  return (
    state.protectedBaseline === true || recordedHash === undefined || currentHash !== recordedHash
  );
}

/**
 * Classify one incoming file and give the hash to record. `kept` records the
 * previous hash: recording the user's own would make the edit the baseline,
 * and the next refresh would replace it without asking.
 *
 * @param overwrite - `--force` or an overwrite answer; always false under `--ignore`
 */
export function classifyRefresh(
  state: RefreshState,
  overwrite: boolean
): { kind: RefreshKind; hash: string | undefined } {
  if (state.currentHash === undefined) return { kind: 'installed', hash: state.incomingHash };
  if (state.currentHash === state.incomingHash) {
    return { kind: 'unchanged', hash: state.incomingHash };
  }
  if (!needsDecision(state)) return { kind: 'refreshed', hash: state.incomingHash };
  if (overwrite) return { kind: 'overwritten', hash: state.incomingHash };
  return { kind: 'kept', hash: state.recordedHash };
}

export interface PlannedRefresh {
  relativePath: string;
  state: RefreshState;
}

/**
 * Hash every incoming `config/` path against its destination and baseline.
 * An empty `baseline` (no trusted metadata) makes every destination untracked.
 */
export async function planConfigRefresh(
  sourceDir: string,
  destDir: string,
  baseline: Record<string, string>,
  protectedPaths: ReadonlySet<string>
): Promise<PlannedRefresh[]> {
  const planned: PlannedRefresh[] = [];
  for (const relativePath of await getConfigFiles(sourceDir)) {
    const destPath = path.join(destDir, relativePath);
    planned.push({
      relativePath,
      state: {
        currentHash: (await fs.pathExists(destPath))
          ? await calculateFileHash(destPath)
          : undefined,
        incomingHash: await calculateFileHash(path.join(sourceDir, relativePath)),
        recordedHash: baseline[relativePath],
        protectedBaseline: protectedPaths.has(relativePath),
      },
    });
  }
  return planned;
}

/** The planned paths that need a decision, with both contents for the prompt. */
export async function detectConflicts(
  sourceDir: string,
  destDir: string,
  planned: PlannedRefresh[]
): Promise<FileConflict[]> {
  const conflicts: FileConflict[] = [];
  for (const { relativePath, state } of planned) {
    if (!needsDecision(state)) continue;
    conflicts.push({
      relativePath,
      userFileContent: await fs.readFile(path.join(destDir, relativePath), 'utf-8'),
      newFileContent: await fs.readFile(path.join(sourceDir, relativePath), 'utf-8'),
      originalHash: state.recordedHash ?? NO_RECORDED_BASELINE,
    });
  }
  return conflicts;
}
