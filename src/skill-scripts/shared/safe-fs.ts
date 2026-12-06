/**
 * Filesystem containment under a workspace root, shared by serve, the CLI, and
 * the skill bundles. Refuses anything that is not a plain file or directory
 * reached through plain directories below the canonical root; links above the
 * root are fine.
 *
 * The `lstat` walk alone is racy. Reads close the window with `O_NOFOLLOW` and
 * an `fstat`; writes with an `O_EXCL` temp file and a re-check before `rename`.
 * On Windows (no `O_NOFOLLOW`) a `dev`/`ino` comparison only narrows the race.
 * A pre-write `realpath` is never evidence of containment. Hard links are out of scope.
 */

import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';

export type SafeFsErrorCode =
  | 'invalid-path'
  | 'outside-root'
  | 'symlink'
  | 'not-found'
  | 'not-a-directory'
  | 'not-a-file'
  | 'too-large'
  | 'fs-error';

/** Returned, never thrown. */
export interface SafeFsError {
  error: SafeFsErrorCode;
  message: string;
}

export interface ResolveContainedOptions {
  /** Accept a leaf that does not exist yet (its parents must still exist). */
  allowMissingLeaf?: boolean;
  /** Required kind of an existing leaf. Defaults to `file`. */
  expect?: 'file' | 'directory';
}

export interface ContainedPath {
  /** The canonical root joined with the checked components. */
  path: string;
  relative: string;
  /** `false` only when `allowMissingLeaf` was set and the leaf is absent. */
  exists: boolean;
  /** `lstat` of the leaf when it exists. */
  stats?: fs.Stats;
}

export interface ReadContainedOptions {
  maxBytes?: number;
}

export interface WriteFileAtomicOptions {
  /** The target must already exist as a regular file. */
  mustExist?: boolean;
  /** Defaults to the existing file's mode, else 0o600. */
  mode?: number;
}

export const DEFAULT_MAX_READ_BYTES = 8 * 1024 * 1024;

const fail = (error: SafeFsErrorCode, message: string): SafeFsError => ({ error, message });

const symlinkRefused = (): SafeFsError =>
  fail('symlink', 'Symbolic links inside the workspace are not allowed.');

const errno = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : undefined;

const canonicalRootOf = (root: string): string | SafeFsError => {
  try {
    return fs.realpathSync.native(path.resolve(root));
  } catch {
    return fail('not-found', 'Workspace root does not exist.');
  }
};

/**
 * `lstat`s every component below `root`. Rejects any link below the root, any
 * non-directory intermediate, and an existing leaf of the wrong kind.
 */
export const resolveContained = (
  root: string,
  input: string,
  options: ResolveContainedOptions = {}
): ContainedPath | SafeFsError => {
  if (typeof input !== 'string' || input.includes('\0')) {
    return fail('invalid-path', 'Path is not valid.');
  }
  const givenRoot = path.resolve(root);
  const canonicalRoot = canonicalRootOf(givenRoot);
  if (typeof canonicalRoot !== 'string') return canonicalRoot;

  // Absolute inputs are usually spelled through the root as the caller knows
  // it, which may be a non-canonical alias; re-base them on the given root
  // before joining onto the canonical one.
  const rel = path.isAbsolute(input) ? path.relative(givenRoot, input) : input;
  const target = path.resolve(canonicalRoot, rel);
  const relative = path.relative(canonicalRoot, target);
  if (
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    relative.includes('\0')
  ) {
    return fail('outside-root', 'Path is outside the workspace root.');
  }

  const kind = options.expect ?? 'file';
  const parts = relative === '' ? [] : relative.split(path.sep);
  let current = canonicalRoot;
  // Seeded with the root so an empty `parts` (the root itself) has leaf stats.
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(canonicalRoot);
  } catch {
    return fail('fs-error', 'Could not inspect path.');
  }

  for (let i = 0; i < parts.length; i += 1) {
    const isLeaf = i === parts.length - 1;
    current = path.join(current, parts[i] as string);
    try {
      stats = fs.lstatSync(current);
    } catch (err) {
      const code = errno(err);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        if (isLeaf && options.allowMissingLeaf) {
          return { path: current, relative, exists: false };
        }
        return fail('not-found', 'Path does not exist.');
      }
      return fail('fs-error', 'Could not inspect path.');
    }
    if (stats.isSymbolicLink()) return symlinkRefused();
    if (!isLeaf && !stats.isDirectory()) {
      return fail('not-a-directory', 'A path component is not a directory.');
    }
  }

  if (kind === 'directory' && !stats.isDirectory()) {
    return fail('not-a-directory', 'Path is not a directory.');
  }
  if (kind === 'file' && !stats.isFile()) {
    return fail('not-a-file', 'Path is not a regular file.');
  }
  return { path: current, relative, exists: true, stats };
};

/** Creates missing directories below the root one component at a time, refusing links at every level. */
export const ensureContainedDirectory = (
  root: string,
  input: string
): { path: string } | SafeFsError => {
  const resolved = resolveContained(root, input, { expect: 'directory', allowMissingLeaf: true });
  if ('error' in resolved) {
    if (resolved.error !== 'not-found') return resolved;
    // A parent is missing: create it first, then retry this level.
    const parent = path.dirname(input);
    if (parent === input || path.resolve(root, parent) === path.resolve(root)) return resolved;
    const ensuredParent = ensureContainedDirectory(root, parent);
    return 'error' in ensuredParent ? ensuredParent : ensureContainedDirectory(root, input);
  }
  if (resolved.exists) return { path: resolved.path };
  try {
    fs.mkdirSync(resolved.path);
  } catch (err) {
    if (errno(err) !== 'EEXIST') return fail('fs-error', 'Could not create directory.');
  }
  try {
    const created = fs.lstatSync(resolved.path);
    if (created.isSymbolicLink()) return symlinkRefused();
    if (!created.isDirectory()) return fail('not-a-directory', 'Path is not a directory.');
  } catch {
    return fail('fs-error', 'Could not inspect path.');
  }
  return { path: resolved.path };
};

/** Size-bounded UTF-8 read. `O_NONBLOCK` so a FIFO cannot block the open. */
export const readContainedFile = (
  root: string,
  input: string,
  options: ReadContainedOptions = {}
): { path: string; content: string } | SafeFsError => {
  const resolved = resolveContained(root, input);
  if ('error' in resolved) return resolved;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_READ_BYTES;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants as Record<string, number | undefined>;
  const flags = (O_RDONLY ?? 0) | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0);

  let fd: number;
  try {
    fd = fs.openSync(resolved.path, flags);
  } catch (err) {
    const code = errno(err);
    if (code === 'ELOOP') return symlinkRefused();
    if (code === 'ENOENT') return fail('not-found', 'Path does not exist.');
    return fail('fs-error', 'Could not open file.');
  }

  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) return fail('not-a-file', 'Path is not a regular file.');
    if (O_NOFOLLOW === undefined && resolved.stats) {
      // Windows: no O_NOFOLLOW, so require the opened file to be the one lstat saw.
      if (opened.dev !== resolved.stats.dev || opened.ino !== resolved.stats.ino) {
        return fail('symlink', 'Path changed between inspection and open.');
      }
    }
    if (opened.size > maxBytes) return fail('too-large', 'File exceeds the size limit.');

    const chunks: Buffer[] = [];
    let total = 0;
    const chunk = Buffer.alloc(64 * 1024);
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      total += read;
      if (total > maxBytes) return fail('too-large', 'File exceeds the size limit.');
      chunks.push(Buffer.from(chunk.subarray(0, read)));
    }
    return { path: resolved.path, content: Buffer.concat(chunks, total).toString('utf8') };
  } catch {
    return fail('fs-error', 'Could not read file.');
  } finally {
    fs.closeSync(fd);
  }
};

interface AtomicWritePlan {
  target: string;
  temp: string;
  mode: number;
  mustExist: boolean;
}

const planAtomicWrite = (
  root: string,
  input: string,
  options: WriteFileAtomicOptions
): AtomicWritePlan | SafeFsError => {
  const mustExist = options.mustExist === true;
  const resolved = resolveContained(root, input, { allowMissingLeaf: !mustExist });
  if ('error' in resolved) return resolved;
  if (mustExist && !resolved.exists) return fail('not-found', 'Path does not exist.');

  const target = resolved.path;
  const mode =
    options.mode ?? (resolved.exists && resolved.stats ? resolved.stats.mode & 0o777 : 0o600);
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomBytes(8).toString('hex')}.tmp`
  );
  return { target, temp, mode, mustExist };
};

const recheckTarget = (target: string, mustExist: boolean): SafeFsError | undefined => {
  try {
    const again = fs.lstatSync(target);
    if (again.isSymbolicLink()) return symlinkRefused();
    if (!again.isFile()) return fail('not-a-file', 'Path is not a regular file.');
  } catch (err) {
    if (errno(err) !== 'ENOENT') return fail('fs-error', 'Could not inspect path.');
    if (mustExist) return fail('not-found', 'Path does not exist.');
  }
  return undefined;
};

/** Exclusive random temp file, `fsync`, rename. The temp file is removed on every failure. */
export const writeFileAtomic = async (
  root: string,
  input: string,
  content: string | Buffer,
  options: WriteFileAtomicOptions = {}
): Promise<{ path: string } | SafeFsError> => {
  const plan = planAtomicWrite(root, input, options);
  if ('error' in plan) return plan;
  const { target, temp, mode, mustExist } = plan;

  let handle: fs.promises.FileHandle | undefined;
  let renamed = false;
  try {
    // 'wx' is O_CREAT|O_EXCL: it fails rather than follow a link at `temp`.
    handle = await fs.promises.open(temp, 'wx', 0o600);
    await handle.writeFile(content);
    await handle.sync();
    if (mode !== 0o600) await handle.chmod(mode);
    await handle.close();
    handle = undefined;

    const refused = recheckTarget(target, mustExist);
    if (refused) return refused;

    await fs.promises.rename(temp, target);
    renamed = true;
    return { path: target };
  } catch {
    return fail('fs-error', 'Could not write file.');
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    if (!renamed) await fs.promises.unlink(temp).catch(() => undefined);
  }
};

/** Synchronous {@link writeFileAtomic}, with the same guarantees. */
export const writeFileAtomicSync = (
  root: string,
  input: string,
  content: string | Buffer,
  options: WriteFileAtomicOptions = {}
): { path: string } | SafeFsError => {
  const plan = planAtomicWrite(root, input, options);
  if ('error' in plan) return plan;
  const { target, temp, mode, mustExist } = plan;

  let fd: number | undefined;
  let renamed = false;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    if (mode !== 0o600) fs.fchmodSync(fd, mode);
    fs.closeSync(fd);
    fd = undefined;

    const refused = recheckTarget(target, mustExist);
    if (refused) return refused;

    fs.renameSync(temp, target);
    renamed = true;
    return { path: target };
  } catch {
    return fail('fs-error', 'Could not write file.');
  } finally {
    try {
      if (fd !== undefined) fs.closeSync(fd);
    } catch {
      // Already closed.
    }
    try {
      if (!renamed) fs.unlinkSync(temp);
    } catch {
      // Nothing to clean up.
    }
  }
};
