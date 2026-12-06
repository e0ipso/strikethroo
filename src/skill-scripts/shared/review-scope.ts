import { execGit, execGitDiffAllowingChanges, splitNulDelimited } from './git-utils';

const GENERATED_ATTRIBUTES = ['linguist-generated', 'linguist-vendored'] as const;

/** Any other value, including bare `set`, marks the path, as GitHub's linguist reads it. */
const ATTRIBUTE_UNMARKED: ReadonlySet<string> = new Set(['unspecified', 'unset', 'false']);

/**
 * The `files` marked generated or vendored. Paths go over stdin, so a name is
 * never an argument. `null` on failure, never "nothing excluded".
 */
const attributeExcluded = (workspace: string, files: readonly string[]): Set<string> | null => {
  const excluded = new Set<string>();
  if (files.length === 0) return excluded;
  const report = execGit(
    ['-C', workspace, 'check-attr', '--stdin', '-z', ...GENERATED_ATTRIBUTES],
    { input: files.map(file => `${file}\0`).join(''), trim: false }
  );
  if (report === null) return null;
  // Records are `<path>\0<attribute>\0<value>\0`, once per attribute.
  const fields = report.split('\0');
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!ATTRIBUTE_UNMARKED.has(fields[i + 2]!)) excluded.add(fields[i]!);
  }
  return excluded;
};

/** `--no-renames` lists both sides, or a rename's source would stay in as a full deletion. */
const excludedPaths = (workspace: string, baseCommit: string): string[] | null => {
  const changed = execGit(
    ['-C', workspace, 'diff', '--no-renames', '--name-only', '-z', baseCommit, '--'],
    { trim: false }
  );
  if (changed === null) return null;
  const excluded = attributeExcluded(workspace, splitNulDelimited(changed));
  return excluded === null ? null : [...excluded];
};

/** `core.quotePath=false`: a quoted non-ASCII name would silently drop out of `--no-index`. */
const untrackedPaths = (workspace: string): string[] | null => {
  const listed = execGit(
    [
      '-c',
      'core.quotePath=false',
      '-C',
      workspace,
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ],
    { trim: false }
  );
  if (listed === null) return null;
  const files = splitNulDelimited(listed);
  const excluded = attributeExcluded(workspace, files);
  if (excluded === null) return null;
  return files.filter(file => !excluded.has(file));
};

/** Add-diff for one untracked file. `--no-index` numbers the prefixes otherwise. */
const untrackedDiff = (workspace: string, file: string): string | null =>
  execGitDiffAllowingChanges([
    '-C',
    workspace,
    'diff',
    '--no-index',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--',
    '/dev/null',
    file,
  ]);

/**
 * `git diff <base>` against the working tree, plus an add-diff per untracked
 * path, minus generated or vendored paths. Any failed step makes the whole read
 * `null`, so a scope never silently loses a file.
 */
export const readCumulativeDiff = (workspace: string, baseCommit: string): string | null => {
  const excluded = excludedPaths(workspace, baseCommit);
  if (excluded === null) return null;
  const tracked = execGit([
    '-C',
    workspace,
    'diff',
    baseCommit,
    '--',
    '.',
    ...excluded.map(file => `:(exclude,literal)${file}`),
  ]);
  if (tracked === null) return null;
  const untracked = untrackedPaths(workspace);
  if (untracked === null) return null;
  const added: string[] = [];
  for (const file of untracked) {
    const diff = untrackedDiff(workspace, file);
    if (diff === null) return null;
    if (diff.trim() !== '') added.push(diff);
  }
  return [tracked, ...added].filter(part => part.trim() !== '').join('\n');
};
