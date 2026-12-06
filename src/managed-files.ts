/**
 * Files Strikethroo writes outside `config/` (the workspace `.gitignore`).
 * Their hashes live in metadata `managedFiles`, by project-relative path. All
 * access goes through the containment helpers, which refuse links.
 */

import * as crypto from 'crypto';
import * as path from 'path';
import { FileSystemError } from './types';
import {
  ensureContainedDirectory,
  readContainedFile,
  SafeFsError,
  writeFileAtomic,
} from './skill-scripts/shared/safe-fs';
import { needsDecision } from './conflict-detector';

export interface ManagedFile {
  /** Relative to the project root. */
  relativePath: string;
  content: string;
}

export function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Why a contained path was refused, as a sentence for an error message. */
export function describeContainmentRefusal(refusal: SafeFsError): string {
  return refusal.error === 'symlink'
    ? 'it or a parent directory is a symbolic link, which cannot be trusted.'
    : refusal.message;
}

/**
 * @returns `undefined` when the file or a parent is missing
 * @throws FileSystemError when the path cannot be trusted or read, before any write
 */
export function readManagedFile(projectRoot: string, relativePath: string): string | undefined {
  const read = readContainedFile(projectRoot, relativePath);
  if (!('error' in read)) return read.content;
  if (read.error === 'not-found') return undefined;
  throw new FileSystemError(
    `Cannot refresh ${relativePath}: ${describeContainmentRefusal(read)} Replace it with a ` +
      'regular file or directory and re-run the command.'
  );
}

export async function writeManagedFile(projectRoot: string, file: ManagedFile): Promise<void> {
  const target = path.join(projectRoot, file.relativePath);
  const ensured = ensureContainedDirectory(projectRoot, path.dirname(target));
  if ('error' in ensured) {
    throw new FileSystemError(`Cannot write ${file.relativePath}: ${ensured.message}`);
  }
  const written = await writeFileAtomic(projectRoot, target, file.content, { mode: 0o644 });
  if ('error' in written) {
    throw new FileSystemError(`Cannot write ${file.relativePath}: ${written.message}`);
  }
}

/**
 * Write the incoming version unconditionally.
 *
 * @returns The replaced local content when it had changes of its own, so the
 *   caller can show what was lost; otherwise `undefined`
 */
export async function replaceManagedFile(
  projectRoot: string,
  file: ManagedFile,
  recordedHash: string | undefined
): Promise<string | undefined> {
  const current = readManagedFile(projectRoot, file.relativePath);
  const currentHash = current === undefined ? undefined : hashContent(current);
  const incomingHash = hashContent(file.content);
  if (currentHash !== incomingHash) {
    await writeManagedFile(projectRoot, file);
  }
  return needsDecision({ currentHash, incomingHash, recordedHash }) ? current : undefined;
}
