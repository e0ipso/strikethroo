/** Init command: creates or refreshes the `.ai/strikethroo/` workspace. */

import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import {
  InitOptions,
  CommandResult,
  ConflictResolution,
  FileConflict,
  InitMetadata,
  Harness,
  FileSystemError,
} from './types';
import { DIVIDER, formatSectionHeader, toError } from './cli-output';
import { ensureContainedDirectory } from './skill-scripts/shared/safe-fs';
import { resolveInitHarnesses } from './resolve-init-harnesses';
import {
  calculateFileHash,
  loadMetadata,
  saveMetadata,
  getPackageVersion,
  CURRENT_WORKSPACE_SCHEMA_VERSION,
} from './metadata';
import {
  classifyRefresh,
  detectConflicts,
  listFiles,
  planConfigRefresh,
  PlannedRefresh,
} from './conflict-detector';
import {
  describeContainmentRefusal,
  hashContent,
  ManagedFile,
  replaceManagedFile,
} from './managed-files';
import { promptForConflicts, showReplacedLocalChangesDiff } from './prompts';
import { prepareProfileImport, PreparedProfileImport } from './profiles';
import { toTerminalText } from './skill-scripts/shared/terminal-text';

/**
 * npm drops a packed `.gitignore` and renames a surviving one to `.npmignore`,
 * so the template ships as `gitignore` and is renamed at copy time.
 */
const WORKSPACE_IGNORE_TEMPLATE = 'gitignore';
const WORKSPACE_IGNORE_MANAGED_PATH = path.join('.ai', 'strikethroo', '.gitignore');

const SHIPPED_TEMPLATE_DIR = path.join(__dirname, '..', 'templates', 'strikethroo');

/** Never follows a link, so a planted `config` or `config/hooks` link cannot carry a write out. */
function ensureProjectDirectory(projectRoot: string, dir: string): void {
  const ensured = ensureContainedDirectory(projectRoot, dir);
  if ('error' in ensured) {
    throw new FileSystemError(
      `Cannot write into ${dir}: ${describeContainmentRefusal(ensured)} Replace it with a ` +
        'regular directory and re-run the command.'
    );
  }
}

async function collectFiles(dir: string): Promise<string[]> {
  return (await listFiles(dir)).filter(file => path.basename(file) !== '.init-metadata.json');
}

/** Create or refresh `.ai/strikethroo/` from the bundled templates. */
export async function init(options: InitOptions): Promise<CommandResult> {
  let preparedProfile: PreparedProfileImport | undefined;
  try {
    const projectRoot = path.resolve(options.destinationDirectory || '.');
    const workspaceDir = path.join(projectRoot, '.ai', 'strikethroo');

    // Everything that can fail on input, including the profile import, runs before any write.
    const conflictPolicy = resolveConflictPolicy(options);
    const existingMetadata = await loadMetadata(path.join(workspaceDir, '.init-metadata.json'));
    const { harnesses } = resolveInitHarnesses({
      explicit: options.harnesses,
      saved: existingMetadata?.harnesses,
    });

    if (options.profile) {
      preparedProfile = await prepareProfileImport(options.profile, SHIPPED_TEMPLATE_DIR);
    }

    const isUpdate = options.mode === 'update';
    if (!isUpdate) {
      console.log(chalk.bold.white('\nStrikethroo Initialization'));
      console.log(chalk.gray(DIVIDER));
    }

    console.log(formatSectionHeader('Configuration'));
    console.log(`  ${chalk.cyan('●')} Target Directory: ${projectRoot}`);
    console.log(`  ${chalk.cyan('●')} Harnesses: ${harnesses.join(', ')}`);

    if (preparedProfile) {
      displayProfileSection(preparedProfile);
    }

    console.log(formatSectionHeader('Setup Progress'));
    console.log(`  ${chalk.green('✓')} Creating .ai/strikethroo directory structure`);
    // The destination is the containment root, so only it is created plainly.
    await fs.ensureDir(projectRoot);
    for (const dir of ['plans', 'archive', 'config/hooks']) {
      ensureProjectDirectory(projectRoot, path.join(workspaceDir, dir));
    }

    console.log(`  ${chalk.green('✓')} Copying common template files`);
    await refreshWorkspace(
      projectRoot,
      conflictPolicy,
      harnesses,
      preparedProfile,
      existingMetadata
    );

    console.log(formatSectionHeader('Created Files'));
    console.log(chalk.cyan('  Common Configuration:'));
    for (const file of await collectFiles(workspaceDir)) {
      console.log(`    ${chalk.blue('●')} ${file}`);
    }

    if (!isUpdate) {
      console.log(`\n${chalk.green('✓')} Strikethroo initialized successfully!`);
      console.log(chalk.gray(DIVIDER));
      console.log(
        '\nNext: run `npx skills add e0ipso/strikethroo` to install the task skills for your harness(es).'
      );
      console.log(`\n  📚 Documentation: ${chalk.cyan('https://strikethroo.canpicasoft.com')}\n`);
      displayWorkflowHelp();
    }

    return {
      success: true,
      message: isUpdate
        ? 'Strikethroo workspace refreshed successfully!'
        : 'Strikethroo initialized successfully!',
      data: { harnesses },
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : 'Initialization failed with unknown error';
    console.error(chalk.red(`\n✗ Initialization failed: ${errorMessage}\n`));
    return { success: false, message: errorMessage, error: toError(error) };
  } finally {
    await preparedProfile?.cleanup();
  }
}

function displayProfileSection({ manifest, source }: PreparedProfileImport): void {
  // Every manifest string comes from the profile, possibly a remote one.
  const t = toTerminalText;
  console.log(formatSectionHeader('Strikethroo Profile'));
  console.log(`  ${chalk.cyan('●')} Name: ${t(manifest.name)}`);
  console.log(`  ${chalk.cyan('●')} Description: ${t(manifest.description)}`);
  console.log(`  ${chalk.cyan('●')} Source: ${t(source)}`);

  if (manifest.requires && manifest.requires.length > 0) {
    console.log(chalk.yellow.bold('\n  This strikethroo profile assumes you have:'));
    for (const requirement of manifest.requires) {
      const hint = requirement.install ? chalk.gray(` — install: ${t(requirement.install)}`) : '';
      console.log(
        `    ${chalk.yellow('▲')} ${chalk.bold(`${t(requirement.name)} (${requirement.kind})`)}${hint}`
      );
    }
  }

  if (manifest.recommends && manifest.recommends.length > 0) {
    console.log(chalk.gray('\n  This strikethroo profile pairs well with:'));
    for (const recommendation of manifest.recommends) {
      const hint = recommendation.install ? ` — install: ${t(recommendation.install)}` : '';
      console.log(chalk.gray(`    ● ${t(recommendation.name)} (${recommendation.kind})${hint}`));
    }
  }
}

type RefreshOutcome = ReturnType<typeof classifyRefresh> & { relativePath: string };

/** How a conflict is settled: ask, `--force`, or `--ignore`. */
type ConflictPolicy = 'prompt' | 'overwrite' | 'keep';

function resolveConflictPolicy(options: Pick<InitOptions, 'force' | 'ignore'>): ConflictPolicy {
  if (options.force && options.ignore) {
    throw new Error('--force and --ignore cannot be used together.');
  }
  if (options.force) return 'overwrite';
  if (options.ignore) return 'keep';
  return 'prompt';
}

/**
 * Refresh the templates and the workspace `.gitignore`, then write metadata.
 * All conflicts go to one prompt before any write, so a session that cannot
 * prompt fails with nothing written. Metadata is written last, so a failed
 * write leaves the previous metadata in place. See kenkeep
 * `cli/practice-init-refresh-kept-file-keeps-its-old-baseline`.
 *
 * @param profile - The profile this refresh imports; its staging tree is the source
 */
async function refreshWorkspace(
  projectRoot: string,
  policy: ConflictPolicy,
  harnesses: Harness[],
  profile: PreparedProfileImport | undefined,
  existingMetadata: InitMetadata | null
): Promise<void> {
  const sourceDir = profile?.stagingDir ?? SHIPPED_TEMPLATE_DIR;
  const destDir = path.join(projectRoot, '.ai', 'strikethroo');

  if (!(await fs.pathExists(sourceDir))) {
    throw new Error(`Template directory not found: ${sourceDir}`);
  }

  // Create or check every target directory first, so no later step goes through a link.
  for (const file of await collectFiles(sourceDir)) {
    ensureProjectDirectory(
      projectRoot,
      path.dirname(path.join(destDir, path.relative(sourceDir, file)))
    );
  }

  const baseline = existingMetadata?.files ?? {};
  const protectedPaths = new Set<string>(profile ? [] : (existingMetadata?.profile?.files ?? []));
  const planned = await planConfigRefresh(sourceDir, destDir, baseline, protectedPaths);

  let resolutions = new Map<string, ConflictResolution>();
  if (policy !== 'overwrite') {
    const conflicts = await detectConflicts(sourceDir, destDir, planned);
    if (policy === 'keep') {
      reportKeptConflicts(conflicts);
    } else if (conflicts.length > 0) {
      if (!existingMetadata) {
        console.log(
          chalk.yellow(
            '\n⚠  .init-metadata.json is missing or unusable, so no file has a trusted baseline.'
          )
        );
      }
      console.log(
        chalk.yellow(
          `\n⚠  ${conflicts.length} file(s) differ from the incoming version and need a decision.\n`
        )
      );
      resolutions = await promptForConflicts(conflicts);
    }
  }
  // promptForConflicts expands the -all answers, so only `keep` and `overwrite` remain.
  const overwrite = (relativePath: string): boolean =>
    policy === 'overwrite' || resolutions.get(relativePath) === 'overwrite';

  const outcomes = await applyConfigRefresh(sourceDir, destDir, planned, overwrite);
  await copyUntrackedTemplateFiles(sourceDir, destDir);
  const ignoreHash = await refreshWorkspaceIgnoreFile(
    sourceDir,
    projectRoot,
    existingMetadata?.managedFiles?.[WORKSPACE_IGNORE_MANAGED_PATH]
  );

  await saveMetadata(path.join(destDir, '.init-metadata.json'), {
    version: getPackageVersion(),
    workspaceSchemaVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
    timestamp: new Date().toISOString(),
    files: recordBaselines(baseline, outcomes),
    managedFiles: { [WORKSPACE_IGNORE_MANAGED_PATH]: ignoreHash },
    profile: recordProfile(existingMetadata, profile, outcomes),
    harnesses,
  });
}

function reportKeptConflicts(conflicts: FileConflict[]): void {
  if (conflicts.length === 0) return;
  console.log(
    chalk.yellow(
      `\n⚠  --ignore kept ${conflicts.length} file(s) that differ from the incoming version:`
    )
  );
  for (const conflict of conflicts) {
    console.log(chalk.yellow(`    ${conflict.relativePath}`));
  }
  console.log('');
}

/** Apply one outcome per planned `config/` path. */
async function applyConfigRefresh(
  sourceDir: string,
  destDir: string,
  planned: PlannedRefresh[],
  overwrite: (relativePath: string) => boolean
): Promise<RefreshOutcome[]> {
  const outcomes: RefreshOutcome[] = [];
  for (const { relativePath, state } of planned) {
    const destPath = path.join(destDir, relativePath);
    // Hash again: the user may have edited the file while the conflict prompt was open.
    const currentHash = (await fs.pathExists(destPath))
      ? await calculateFileHash(destPath)
      : undefined;
    const outcome = classifyRefresh({ ...state, currentHash }, overwrite(relativePath));
    if (outcome.kind !== 'kept' && outcome.kind !== 'unchanged') {
      await fs.copy(path.join(sourceDir, relativePath), destPath, { overwrite: true });
    }
    outcomes.push({ relativePath, ...outcome });
  }
  return outcomes;
}

/**
 * A recorded path the incoming tree no longer ships keeps its hash: dropping
 * one that is also gone from disk would erase the deletion `validate` reports.
 */
function recordBaselines(
  baseline: Record<string, string>,
  outcomes: RefreshOutcome[]
): Record<string, string> {
  const files: Record<string, string> = { ...baseline };
  for (const { relativePath, hash } of outcomes) {
    if (hash !== undefined) {
      files[relativePath] = hash;
    }
  }
  return files;
}

/**
 * A refresh without an import keeps protecting only the profile files the user
 * kept; every other outcome now holds the incoming version.
 */
function recordProfile(
  existingMetadata: InitMetadata | null,
  profile: PreparedProfileImport | undefined,
  outcomes: RefreshOutcome[]
): InitMetadata['profile'] {
  if (profile) {
    return {
      name: profile.manifest.name,
      source: profile.source,
      importedAt: new Date().toISOString(),
      files: profile.configFiles,
    };
  }
  const previous = existingMetadata?.profile;
  if (!previous?.files) return previous;
  const kept = new Set(
    outcomes.filter(outcome => outcome.kind === 'kept').map(outcome => outcome.relativePath)
  );
  return { ...previous, files: previous.files.filter(file => kept.has(file)) };
}

/** Strikethroo-owned entries outside `config/`, such as `README.md`, refresh without a hash check. */
async function copyUntrackedTemplateFiles(sourceDir: string, destDir: string): Promise<void> {
  await fs.copy(sourceDir, destDir, {
    overwrite: true,
    filter: src => {
      const [first] = path.relative(sourceDir, src).split(path.sep);
      return first !== 'config' && first !== WORKSPACE_IGNORE_TEMPLATE;
    },
  });
}

/**
 * Always writes the incoming version, or an older workspace would keep leaking
 * the paths a new entry covers. Replaced local changes are shown as a diff.
 *
 * @returns The written file's hash, for `managedFiles`
 */
async function refreshWorkspaceIgnoreFile(
  sourceDir: string,
  projectRoot: string,
  recordedHash: string | undefined
): Promise<string> {
  const source = path.join(sourceDir, WORKSPACE_IGNORE_TEMPLATE);
  if (!(await fs.pathExists(source))) {
    throw new Error(
      `Workspace ignore template not found: ${source}. The published package must ship ` +
        `templates/strikethroo/${WORKSPACE_IGNORE_TEMPLATE}.`
    );
  }
  const file: ManagedFile = {
    relativePath: WORKSPACE_IGNORE_MANAGED_PATH,
    content: await fs.readFile(source, 'utf-8'),
  };
  const replaced = await replaceManagedFile(projectRoot, file, recordedHash);
  if (replaced !== undefined) {
    showReplacedLocalChangesDiff(file.relativePath, replaced, file.content);
  }
  return hashContent(file.content);
}

export async function isInitialized(baseDir?: string): Promise<boolean> {
  return fs.pathExists(path.resolve(baseDir || '.', '.ai/strikethroo'));
}

function displayWorkflowHelp(): void {
  console.log(formatSectionHeader('Suggested Workflow'));
  console.log(`  ${chalk.cyan('●')} Install the task skills:`);
  console.log(`      ${chalk.gray('npx skills add e0ipso/strikethroo')}`);
  console.log('');
  console.log(`  ${chalk.cyan('●')} Ask your AI to plan, decompose, then execute.`);
  console.log(
    `    The skills cover plan creation, refinement, task generation, and blueprint execution.`
  );
  console.log('');
  console.log(`  ${chalk.cyan('●')} Review intermediate artifacts between steps:`);
  console.log(`      ${chalk.gray('.ai/strikethroo/plans/')}`);
  console.log('');
  console.log(
    chalk.yellow(`💡 Reviewing the plan and the task list before execution is recommended.`)
  );
  console.log('');
}

export { resolveInitHarnesses, normalizeSavedHarnesses } from './resolve-init-harnesses';
export type { ResolveInitHarnessesInput } from './resolve-init-harnesses';
