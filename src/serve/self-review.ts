/**
 * Launches the external `self-review` binary on a plan file inside `plans/` or
 * `archive/`: detached, with an argv array, never through a shell. The launch
 * registry is in-memory per server, not a job manager; detached children can
 * outlive it.
 */

import * as path from 'path';
import { spawn } from 'child_process';
import { resolveContained } from '../skill-scripts/shared/safe-fs';
import { isFile } from './root';

export const SELF_REVIEW_BINARY = 'self-review';
export const MAX_CONCURRENT_SELF_REVIEWS = 2;

/** Keyed by the environment inputs that affect the scan. */
const availabilityCache = new Map<string, boolean>();

/** Looks for the file on `PATH` and never executes it, so it cannot hang. */
export const isSelfReviewAvailable = (
  env: Record<string, string | undefined> = process.env
): boolean => {
  const pathVar = env.PATH ?? env.Path ?? '';
  const windows = process.platform === 'win32';
  const key = `${process.platform}:${pathVar}:${windows ? (env.PATHEXT ?? '') : ''}`;
  const cached = availabilityCache.get(key);
  if (cached !== undefined) return cached;

  const exts = windows ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  const result = pathVar
    .split(path.delimiter)
    .filter(Boolean)
    .some(dir => exts.some(ext => isFile(path.join(dir, SELF_REVIEW_BINARY + ext))));
  availabilityCache.set(key, result);
  return result;
};

/** The HTTP response the endpoint sends. */
export interface LaunchResult {
  status: number;
  body: { ok: true } | { ok: false; error: string };
  headers?: Record<string, string>;
}

/** Absolute plan paths whose child is running. */
export type LaunchRegistry = Set<string>;

export const createLaunchRegistry = (): LaunchRegistry => new Set<string>();

const defaultRegistry = createLaunchRegistry();

/** The slice of `ChildProcess` the launcher uses; fakes implement it. */
export interface SpawnedChild {
  once(event: string, listener: (...args: never[]) => void): unknown;
  unref(): void;
}

export interface LaunchDeps {
  available?: () => boolean;
  spawn?: (command: string, args: string[]) => SpawnedChild;
  registry?: LaunchRegistry;
}

const refuse = (status: number, error: string): LaunchResult => ({
  status,
  body: { ok: false, error },
});

/**
 * Client paths are project-relative (`.ai/strikethroo/plans/…`) or absolute.
 * The lexical check picks the subtree; `resolveContained` walks the real path
 * so a symlinked plan file or directory is refused, not followed.
 */
export const resolveReviewPath = (
  root: string,
  clientPath: string
): { absPath: string } | { error: string; status: number } => {
  if (clientPath.trim() === '') {
    return { error: 'A plan path is required.', status: 400 };
  }

  const absRoot = path.resolve(root);
  const projectRoot = path.resolve(absRoot, '..', '..');
  const resolved = path.resolve(projectRoot, clientPath);
  const rel = path.relative(absRoot, resolved);
  const first = rel.split(path.sep)[0];
  const outside = {
    error: 'Plan path must be inside the workspace plans/ or archive/ directory.',
    status: 400,
  };

  if (path.isAbsolute(rel) || first === '..' || (first !== 'plans' && first !== 'archive')) {
    return outside;
  }

  const contained = resolveContained(absRoot, rel);
  if ('error' in contained) {
    switch (contained.error) {
      case 'not-found':
        return { error: 'Plan file not found.', status: 404 };
      case 'not-a-file':
      case 'not-a-directory':
        return { error: 'Plan path does not point to a file.', status: 404 };
      case 'fs-error':
        return { error: 'Plan path could not be inspected.', status: 500 };
      default:
        // invalid-path, outside-root, symlink.
        return outside;
    }
  }

  return { absPath: resolved };
};

/**
 * Answers `200` only after the child's `spawn` event. The plan's slot is taken
 * synchronously before spawning, so two simultaneous requests cannot both
 * launch, and is released when the child exits, errors, or fails to launch.
 */
export const launchSelfReview = async (
  root: string,
  clientPath: string,
  deps: LaunchDeps = {}
): Promise<LaunchResult> => {
  const available = deps.available ?? isSelfReviewAvailable;
  if (!available()) return refuse(409, 'self-review is not installed on PATH.');

  const resolved = resolveReviewPath(root, clientPath);
  if ('error' in resolved) return refuse(resolved.status, resolved.error);

  const registry = deps.registry ?? defaultRegistry;
  const key = resolved.absPath;
  if (registry.has(key)) return refuse(409, 'A self-review is already running for this plan.');
  if (registry.size >= MAX_CONCURRENT_SELF_REVIEWS) {
    return {
      status: 429,
      body: {
        ok: false,
        error: `Too many self-reviews are running (limit ${MAX_CONCURRENT_SELF_REVIEWS}). Try again when one finishes.`,
      },
      headers: { 'Retry-After': '30' },
    };
  }

  registry.add(key);
  const release = (): void => {
    registry.delete(key);
  };

  const spawnChild =
    deps.spawn ?? ((command, args) => spawn(command, args, { stdio: 'ignore', detached: true }));
  let child: SpawnedChild;
  try {
    child = spawnChild(SELF_REVIEW_BINARY, [key]);
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', (err: unknown) => reject(err));
    });
  } catch {
    release();
    return refuse(500, 'Failed to launch self-review.');
  }

  child.once('exit', release);
  child.once('error', release);
  child.unref();
  return { status: 200, body: { ok: true } };
};
