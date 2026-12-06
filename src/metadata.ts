/** `.init-metadata.json` reads and writes, file hashing, and versions. */

import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { FileSystemError, InitMetadata } from './types';
import { readContainedFile, writeFileAtomic, SafeFsError } from './skill-scripts/shared/safe-fs';
import { errorMessage } from './skill-scripts/shared/primitives';

/**
 * Bump only for an incompatible `.ai/strikethroo/` shape change. Skills bake it
 * at build time to refuse a mismatched workspace.
 */
export const CURRENT_WORKSPACE_SCHEMA_VERSION = 4;

export async function calculateFileHash(filePath: string): Promise<string> {
  return crypto
    .createHash('sha256')
    .update(await fs.readFile(filePath))
    .digest('hex');
}

/**
 * Refuse a link at the metadata file, `.ai/strikethroo`, or `.ai`. The
 * containment helper canonicalizes its root, so it would follow a link at or
 * above the root silently. Missing entries are a first-time init.
 */
async function assertMetadataPathUnlinked(metadataPath: string): Promise<void> {
  const workspaceDir = path.dirname(metadataPath);
  const candidates: Array<[string, 'file' | 'directory']> = [
    [path.dirname(workspaceDir), 'directory'],
    [workspaceDir, 'directory'],
    [metadataPath, 'file'],
  ];
  for (const [candidate, kind] of candidates) {
    let stats: fs.Stats;
    try {
      stats = await fs.lstat(candidate);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return;
      throw new FileSystemError(`Cannot inspect ${candidate}: ${errorMessage(error)}`);
    }
    if (stats.isSymbolicLink()) {
      throw new FileSystemError(
        `${candidate} is a symbolic link. Strikethroo reads and writes workspace metadata only ` +
          `through regular directories and files, so a link here cannot be trusted. Replace the ` +
          `symbolic link with a regular ${kind} (or remove it) and re-run the command.`
      );
    }
  }
}

function describeRefusal(metadataPath: string, refusal: SafeFsError): string {
  switch (refusal.error) {
    case 'symlink':
      return (
        `${metadataPath} is a symbolic link. Replace it with a regular file (or remove it) ` +
        `and re-run the command.`
      );
    case 'not-a-file':
      return `${metadataPath} is not a regular file. Remove it and re-run the command.`;
    default:
      return `Cannot access ${metadataPath}: ${refusal.message}`;
  }
}

/**
 * @returns null when the file is absent or not usable metadata; the caller
 *   decides whether that is a first install or an untrusted baseline
 * @throws FileSystemError for a link or non-regular entry, so a link can never
 *   pass as a first install and bypass conflict protection
 */
export async function loadMetadata(metadataPath: string): Promise<InitMetadata | null> {
  await assertMetadataPathUnlinked(metadataPath);

  const read = readContainedFile(path.dirname(metadataPath), path.basename(metadataPath));
  if ('error' in read) {
    if (read.error === 'not-found') return null;
    throw new FileSystemError(describeRefusal(metadataPath, read));
  }

  try {
    const metadata = JSON.parse(read.content) as InitMetadata;
    if (!metadata.version || !metadata.timestamp || !metadata.files) return null;
    // Workspaces older than the field are schema version 1.
    if (typeof metadata.workspaceSchemaVersion !== 'number') {
      metadata.workspaceSchemaVersion = 1;
    }
    return metadata;
  } catch {
    return null;
  }
}

/** Atomic write inside the workspace directory, never through a link. */
export async function saveMetadata(metadataPath: string, metadata: InitMetadata): Promise<void> {
  await assertMetadataPathUnlinked(metadataPath);
  const workspaceDir = path.dirname(metadataPath);
  await fs.ensureDir(workspaceDir);

  const written = await writeFileAtomic(
    workspaceDir,
    path.basename(metadataPath),
    JSON.stringify(metadata, null, 2)
  );
  if ('error' in written) {
    throw new FileSystemError(describeRefusal(metadataPath, written));
  }
}

export function getPackageVersion(): string {
  return require(path.join(__dirname, '..', 'package.json')).version;
}
