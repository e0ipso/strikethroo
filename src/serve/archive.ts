/**
 * Moves a `done` plan from `plans/` to `archive/` with one atomic rename. Never
 * deletes or edits files and never falls back to copy-then-delete.
 */

import * as fs from 'fs';
import * as path from 'path';
import { getPlanDetail, PlanDetail } from './workspace-model';
import { ensureContainedDirectory, resolveContained } from '../skill-scripts/shared/safe-fs';

/** `lstat`-based existence: a dangling link at the destination still counts. */
const pathExists = (target: string): boolean => {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
};

type ArchiveFailure = {
  ok: false;
  reason: 'not-found' | 'already-archived' | 'not-done' | 'destination-exists' | 'fs-error';
  message: string;
};

export type ArchiveResult = { ok: true; plan: PlanDetail } | ArchiveFailure;

const fail = (reason: ArchiveFailure['reason'], message: string): ArchiveFailure => ({
  ok: false,
  reason,
  message,
});

/**
 * A failed precondition changes nothing on disk. Paths derive from the resolved
 * entry, never from the request's `name`. The only other write creates `archive/`.
 */
export const archivePlan = async (root: string, name: string): Promise<ArchiveResult> => {
  const detail = getPlanDetail(root, name);
  if (!detail) return fail('not-found', `Plan ${name} was not found.`);
  if (detail.archived) return fail('already-archived', `Plan ${name} is already archived.`);
  if (detail.state !== 'done') {
    return fail('not-done', `Plan ${name} is not in the done state and cannot be archived.`);
  }

  // Both ends of the rename are re-derived through the containment helper, so a
  // linked `plans/` or `archive/` cannot carry the move out of the workspace.
  const src = resolveContained(root, path.join('plans', detail.name), { expect: 'directory' });
  if ('error' in src) {
    return fail(
      'fs-error',
      `Plan ${name} could not be archived: its directory is not a plain workspace directory.`
    );
  }
  const archiveDir = resolveContained(root, 'archive', {
    expect: 'directory',
    allowMissingLeaf: true,
  });
  if ('error' in archiveDir) {
    return fail(
      'fs-error',
      `Plan ${name} could not be archived: archive/ is not a plain workspace directory.`
    );
  }
  const dest = path.join(archiveDir.path, detail.name);

  if (pathExists(dest)) {
    return fail(
      'destination-exists',
      `Plan ${name} cannot be archived: a directory already exists at its archive location.`
    );
  }

  try {
    const ensuredArchive = ensureContainedDirectory(root, 'archive');
    if ('error' in ensuredArchive) throw new Error(ensuredArchive.message);
    await fs.promises.rename(src.path, dest);
  } catch {
    return fail('fs-error', `Plan ${name} could not be archived due to a filesystem error.`);
  }

  const moved = getPlanDetail(root, name);
  if (!moved) return fail('fs-error', `Plan ${name} was moved but could not be re-read.`);
  return { ok: true, plan: moved };
};
