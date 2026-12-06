/** Export profile command: packages `config/` (minus CLI-owned `schemas/`) and a `profile.yaml`. */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as yaml from 'js-yaml';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { CommandResult, ProfileError } from './types';
import {
  KEBAB_CASE_PATTERN,
  ProfileManifest,
  ProfileRequirement,
  PROFILE_MANIFEST_SCHEMA_VERSION,
  validateProfilePackage,
} from './profiles';
import { resolveWorkspaceRoot, isResolveError } from './serve/root';
import { DIVIDER, formatSectionHeader, toError } from './cli-output';

export const EXPORT_SHARING_NOTICE =
  '  Review the package before sharing it. It contains config/config.yaml and the\n' +
  '  hooks, templates, and shared files verbatim, including machine-local paths and\n' +
  '  harness CLI arguments. Nothing is detected or redacted.\n';

export type ProfileManifestAnswers = Omit<ProfileManifest, 'schema_version'>;

export interface ExportProfileOptions {
  /** Must be missing or empty. */
  destinationDirectory: string;
  /** Skips the prompts when given. */
  manifest?: ProfileManifestAnswers;
  /** Where workspace-root discovery starts (default: `process.cwd()`). */
  cwd?: string;
}

export async function exportProfile(options: ExportProfileOptions): Promise<CommandResult> {
  try {
    const resolved = resolveWorkspaceRoot({ cwd: options.cwd });
    if (isResolveError(resolved)) {
      throw new ProfileError(`Cannot export a strikethroo profile: ${resolved.error}`);
    }
    const workspaceConfigDir = path.join(resolved.root, 'config');
    if (!(await fs.pathExists(workspaceConfigDir))) {
      throw new ProfileError(
        `Cannot export a strikethroo profile: workspace has no config/ directory ` +
          `(expected ${workspaceConfigDir}). Re-run \`npx strikethroo init\` to restore it.`
      );
    }

    // Refuse links and a used destination before prompting or writing.
    await assertNoSymbolicLinks(workspaceConfigDir);

    const destination = path.resolve(options.destinationDirectory);
    await assertDestinationUsable(destination);

    console.log(chalk.bold.white('\nStrikethroo Profile Export'));
    console.log(chalk.gray(DIVIDER));
    console.log(formatSectionHeader('Configuration'));
    console.log(`  ${chalk.cyan('●')} Workspace: ${resolved.root}`);
    console.log(`  ${chalk.cyan('●')} Destination: ${destination}`);

    const answers = options.manifest ?? (await promptForManifest());
    const manifest = buildManifest(answers);

    console.log(formatSectionHeader('Export Progress'));

    await fs.ensureDir(destination);
    // The whole surface, not a diff against defaults, so the package is self-describing.
    await fs.copy(workspaceConfigDir, path.join(destination, 'config'), {
      filter: src => !isExcludedFromExport(path.relative(workspaceConfigDir, src)),
    });
    console.log(`  ${chalk.green('✓')} Copied config/ (schemas/ excluded — CLI-owned)`);

    await fs.writeFile(path.join(destination, 'profile.yaml'), yaml.dump(manifest), 'utf-8');
    console.log(`  ${chalk.green('✓')} Wrote profile.yaml (schema v${manifest.schema_version})`);

    // Never report success for a package `init --profile` would refuse.
    await validateProfilePackage(destination);
    console.log(`  ${chalk.green('✓')} Validated package against the profile contract`);

    console.log(
      `\n${chalk.green('✓')} strikethroo profile '${manifest.name}' exported to ${destination}\n`
    );
    console.log(chalk.yellow(EXPORT_SHARING_NOTICE));
    console.log(
      chalk.gray(
        '  Publish it by pushing the folder to a git host, or import it directly with\n' +
          `  \`npx strikethroo init --harnesses <list> --profile ${destination}\`.\n`
      )
    );

    return {
      success: true,
      message: `strikethroo profile '${manifest.name}' exported to ${destination}`,
      data: { destination, name: manifest.name },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Profile export failed with unknown error';
    console.error(chalk.red(`\n✗ Profile export failed: ${message}\n`));
    return { success: false, message, error: toError(error) };
  }
}

async function assertDestinationUsable(destination: string): Promise<void> {
  if (!(await fs.pathExists(destination))) {
    return;
  }
  const stat = await fs.stat(destination);
  if (!stat.isDirectory()) {
    throw new ProfileError(
      `Refusing to overwrite existing file at destination: ${destination} ` +
        `(--destination-directory must be a missing or empty directory)`
    );
  }
  const entries = await fs.readdir(destination);
  if (entries.length > 0) {
    throw new ProfileError(
      `Refusing to overwrite non-empty destination: ${destination} already contains ` +
        `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}. ` +
        `Choose a missing or empty directory for the exported strikethroo profile.`
    );
  }
}

/** Whether a `config/`-relative path is in the CLI-owned `schemas/` subtree. */
function isExcludedFromExport(rel: string): boolean {
  return rel === 'schemas' || rel.startsWith(`schemas${path.sep}`);
}

/** Recursive `readdir` reports a link as a link, never as its target. */
async function assertNoSymbolicLinks(configDir: string): Promise<void> {
  for (const entry of await fs.readdir(configDir, { withFileTypes: true, recursive: true })) {
    const rel = path.relative(configDir, path.join(entry.parentPath, entry.name));
    if (entry.isSymbolicLink() && !isExcludedFromExport(rel)) {
      throw new ProfileError(
        `Cannot export a strikethroo profile: config/${rel} is a symbolic link. A package ` +
          `must carry its own copies of every file, so replace the link with a regular ` +
          `file or directory (or remove it) and re-run the export.`
      );
    }
  }
}

/** Stamp the schema version and drop empty optional fields. */
function buildManifest(answers: ProfileManifestAnswers): ProfileManifest {
  const manifest: ProfileManifest = {
    schema_version: PROFILE_MANIFEST_SCHEMA_VERSION,
    name: answers.name,
    description: answers.description,
  };
  if (answers.purpose?.trim()) manifest.purpose = answers.purpose;
  if (answers.tags?.length) manifest.tags = answers.tags;
  if (answers.requires?.length) manifest.requires = answers.requires;
  if (answers.recommends?.length) manifest.recommends = answers.recommends;
  if (answers.author?.trim()) manifest.author = answers.author;
  return manifest;
}

async function promptForManifest(): Promise<ProfileManifestAnswers> {
  console.log(formatSectionHeader('Profile Manifest'));

  const identity = await inquirer.prompt<{
    name: string;
    description: string;
    purpose: string;
    tags: string;
    author: string;
  }>([
    {
      type: 'input',
      name: 'name',
      message: 'Profile name (kebab-case):',
      validate: (value: string) =>
        KEBAB_CASE_PATTERN.test(value.trim()) ||
        'Name must be kebab-case: lowercase letters, digits, and single hyphens (e.g. drupal-kenkeep)',
      filter: (value: string) => value.trim(),
    },
    {
      type: 'input',
      name: 'description',
      message: 'One-line description:',
      validate: (value: string) => value.trim().length > 0 || 'Description is required',
      filter: (value: string) => value.trim(),
    },
    {
      type: 'input',
      name: 'purpose',
      message: 'Purpose (long-form, optional):',
    },
    {
      type: 'input',
      name: 'tags',
      message: 'Tags (comma-separated, optional):',
    },
    {
      type: 'input',
      name: 'author',
      message: 'Author (optional):',
    },
  ]);

  return {
    name: identity.name,
    description: identity.description,
    purpose: identity.purpose.trim(),
    tags: identity.tags
      .split(',')
      .map(tag => tag.trim())
      .filter(tag => tag.length > 0),
    requires: await promptForRequirements('required'),
    recommends: await promptForRequirements('recommended'),
    author: identity.author.trim(),
  };
}

async function promptForRequirements(
  label: 'required' | 'recommended'
): Promise<ProfileRequirement[]> {
  const entries: ProfileRequirement[] = [];
  for (;;) {
    const { add } = await inquirer.prompt<{ add: boolean }>([
      {
        type: 'confirm',
        name: 'add',
        message:
          entries.length === 0
            ? `Add a ${label} skill/tool entry?`
            : `Add another ${label} skill/tool entry?`,
        default: false,
      },
    ]);
    if (!add) return entries;

    const entry = await inquirer.prompt<{ kind: 'skill' | 'tool'; name: string; install: string }>([
      {
        type: 'list',
        name: 'kind',
        message: `Kind of ${label} entry:`,
        choices: [
          { name: 'skill', value: 'skill' },
          { name: 'tool', value: 'tool' },
        ],
      },
      {
        type: 'input',
        name: 'name',
        message: 'Name:',
        validate: (value: string) => value.trim().length > 0 || 'Name is required',
        filter: (value: string) => value.trim(),
      },
      {
        type: 'input',
        name: 'install',
        message: 'Installation hint (optional):',
      },
    ]);

    const requirement: ProfileRequirement = { kind: entry.kind, name: entry.name };
    if (entry.install.trim().length > 0) {
      requirement.install = entry.install.trim();
    }
    entries.push(requirement);
  }
}
