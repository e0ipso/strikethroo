import * as fs from 'fs';
import { execFileSync } from 'child_process';

/** The default 1 MiB maxBuffer overflows on a real cumulative diff, and ENOBUFS reads as git failure. */
const GIT_OUTPUT_LIMIT = 64 * 1024 * 1024;

export interface GitOptions {
  cwd?: string;
  input?: string;
  /** `false` keeps stdout byte-for-byte, which `-z` listings need: a path can end in whitespace. */
  trim?: boolean;
}

const run = (args: readonly string[], opts: GitOptions): string =>
  execFileSync('git', [...args], {
    cwd: opts.cwd,
    input: opts.input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: GIT_OUTPUT_LIMIT,
  });

/** Run `git` with exact argv and no shell, so paths and refs stay data. `null` on any failure. */
export const execGit = (args: readonly string[], opts: GitOptions = {}): string | null => {
  try {
    const out = run(args, opts);
    return opts.trim === false ? out : out.trim();
  } catch {
    return null;
  }
};

/**
 * For `git diff --no-index`, which exits 1 when the paths differ. Exit 1 counts
 * only with output: an unreadable path also exits 1 but prints nothing.
 * Untrimmed, because callers concatenate diffs.
 */
export const execGitDiffAllowingChanges = (
  args: readonly string[],
  opts: GitOptions = {}
): string | null => {
  try {
    return run(args, opts);
  } catch (error) {
    const failure = error as { status?: unknown; stdout?: unknown };
    if (failure.status === 1 && typeof failure.stdout === 'string' && failure.stdout.length > 0) {
      return failure.stdout;
    }
    return null;
  }
};

/** Split a `-z` listing, dropping the empty tail after the last `\0`. */
export const splitNulDelimited = (listing: string): string[] =>
  listing.split('\0').filter(entry => entry.length > 0);

export const isGitRepository = (): boolean =>
  execGit(['rev-parse', '--is-inside-work-tree']) === 'true';

export const isCommitSha = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value);

/** The captured review scope anchor. An invalid anchor is absent to both capture and review. */
export const readBaseCommit = (filePath: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const candidate = (parsed as { baseCommit?: unknown } | null)?.baseCommit;
    return isCommitSha(candidate) ? candidate : null;
  } catch {
    return null;
  }
};
