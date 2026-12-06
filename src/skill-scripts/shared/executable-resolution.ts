import * as fs from 'fs';
import * as path from 'path';

/**
 * The one answer to "can we launch this", shared by dispatch, the readiness
 * cache, and the review gate's `xmllint` check. A regular file passing `X_OK`
 * (`F_OK` on win32). The path is canonical because the availability cache keys
 * on it. `src/serve/self-review.ts` keeps its own presence-only scan on purpose.
 */
export interface ExecutableResolutionEnvironment {
  env?: Readonly<Record<string, string | undefined>>;
  platform?: typeof process.platform;
}

const DEFAULT_PATHEXT = '.EXE;.CMD;.BAT;.COM';

const hasPathSeparator = (executable: string): boolean => /[\\/]/.test(executable);

export const resolveExecutablePath = (
  executable: string,
  environment: ExecutableResolutionEnvironment = {}
): string | null => {
  const env = environment.env ?? process.env;
  const platform = environment.platform ?? process.platform;
  const win32 = platform === 'win32';
  const suffixes = win32
    ? ['', ...(env.PATHEXT ?? DEFAULT_PATHEXT).split(';').filter(Boolean)]
    : [''];
  const directories = hasPathSeparator(executable)
    ? ['']
    : (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const mode = win32 ? fs.constants.F_OK : fs.constants.X_OK;
  for (const directory of directories) {
    for (const suffix of suffixes) {
      const candidate = path.resolve(directory, `${executable}${suffix}`);
      try {
        fs.accessSync(candidate, mode);
        if (fs.statSync(candidate).isFile()) return fs.realpathSync(candidate);
      } catch {
        // Not here, or not runnable: try the next suffix or PATH entry.
      }
    }
  }
  return null;
};

export const executableResolves = (
  executable: string,
  environment?: ExecutableResolutionEnvironment
): boolean => resolveExecutablePath(executable, environment) !== null;
