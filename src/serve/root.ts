/**
 * Workspace root resolution for the CLI, keyed on `.init-metadata.json`. Not
 * `findStrikethrooRoot`: it exits on schema-version skew, which `validate` must
 * report, and importing it would pull `src/skill-scripts/` into `dist/`.
 */

import * as fs from 'fs';
import * as path from 'path';

/** `root` is the absolute `.ai/strikethroo` directory; `error` is user-facing. */
type ResolveError = { error: string };
export type ResolveResult = { root: string } | ResolveError;

export const isResolveError = (result: ResolveResult): result is ResolveError =>
  (result as ResolveError).error !== undefined;

const INIT_MESSAGE = 'Run `npx strikethroo init` first.';

export const isFile = (candidate: string): boolean => {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
};

const isInitializedStrikethrooDir = (dir: string): boolean =>
  isFile(path.join(dir, '.init-metadata.json'));

/**
 * `workspace` is tried as a project directory first, then as the workspace
 * itself (bare fixture trees). Otherwise walks up from `cwd`. Never throws.
 */
export const resolveWorkspaceRoot = (
  options: { workspace?: string; cwd?: string } = {}
): ResolveResult => {
  if (options.workspace) {
    const given = path.resolve(options.workspace);
    const nested = path.join(given, '.ai', 'strikethroo');
    if (isInitializedStrikethrooDir(nested)) return { root: nested };
    if (isInitializedStrikethrooDir(given)) return { root: given };
    return {
      error:
        `Path ${given} is not an initialized strikethroo workspace: ` +
        `neither it nor ${nested} holds .init-metadata.json. ${INIT_MESSAGE}`,
    };
  }

  const start = path.resolve(options.cwd ?? process.cwd());
  for (let current = start; ; current = path.dirname(current)) {
    const strikethrooDir = path.join(current, '.ai', 'strikethroo');
    if (isInitializedStrikethrooDir(strikethrooDir)) return { root: strikethrooDir };
    if (path.dirname(current) === current) break;
  }
  return {
    error: `No initialized strikethroo workspace found from ${start} upward. ${INIT_MESSAGE}`,
  };
};
