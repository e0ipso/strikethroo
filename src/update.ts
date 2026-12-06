/** Update command: refresh the workspace via init, then update the workflow skills. */

import * as path from 'path';
import { spawn } from 'child_process';
import { stripVTControlCharacters } from 'util';
import type { Writable } from 'stream';
import chalk from 'chalk';
import { init } from './index';
import { loadMetadata } from './metadata';
import { resolveInitHarnesses } from './resolve-init-harnesses';
import { CommandResult, UpdateOptions } from './types';
import { DIVIDER, formatSectionHeader, toError } from './cli-output';
import { errorMessage } from './skill-scripts/shared/primitives';

export const STRIKETHROO_WORKFLOW_SKILLS = [
  'st-create-plan',
  'st-refine-plan',
  'st-generate-tasks',
  'st-execute-blueprint',
  'st-execute-task',
  'st-full-workflow',
  'st-code-review',
] as const;

export const SKILLS_INSTALLER_EXECUTABLE = 'npx';
export const SKILLS_INSTALLER_STDIO = ['inherit', 'pipe', 'pipe'] as const;

export function buildSkillsInstallerArgs(): string[] {
  return ['skills', 'update', ...STRIKETHROO_WORKFLOW_SKILLS];
}

export interface UpdateResult extends CommandResult {
  workspaceSuccess: boolean;
  skillsSuccess: boolean;
}

/**
 * Inherits stdin for the installer's prompts and tees its output, because the
 * installer can exit 0 without updating anything.
 */
export async function runSkillsInstaller(cwd: string): Promise<{ success: boolean; code: number }> {
  return new Promise(resolve => {
    let incomplete = false;
    const observe = (destination: Writable): ((chunk: string) => void) => {
      let tail = '';
      return chunk => {
        destination.write(chunk);
        const text = stripVTControlCharacters(tail + chunk);
        if (
          /Cancelled|No installed skills found matching:|cannot be (?:checked|updated) automatically|No project skills can be updated in place|✗ Failed to check/i.test(
            text
          )
        ) {
          incomplete = true;
        }
        tail = text.slice(-1024);
      };
    };
    const child = spawn(SKILLS_INSTALLER_EXECUTABLE, buildSkillsInstallerArgs(), {
      cwd,
      shell: false,
      stdio: [...SKILLS_INSTALLER_STDIO],
      env: process.env,
    });
    child.stdout?.setEncoding('utf8').on('data', observe(process.stdout));
    child.stderr?.setEncoding('utf8').on('data', observe(process.stderr));

    child.on('error', () => {
      resolve({ success: false, code: 1 });
    });

    child.on('close', code => {
      const success = code === 0 && !incomplete;
      resolve({ success, code: success ? 0 : code || 1 });
    });
  });
}

function failedUpdate(message: string, error?: Error): UpdateResult {
  console.error(chalk.red(`\n✗ Update failed: ${message}\n`));
  return { success: false, workspaceSuccess: false, skillsSuccess: false, message, error };
}

export async function update(options: UpdateOptions): Promise<UpdateResult> {
  const baseDir = options.destinationDirectory || '.';

  let harnesses: string;
  try {
    const existingMetadata = await loadMetadata(
      path.resolve(baseDir, '.ai/strikethroo/.init-metadata.json')
    );
    if (!existingMetadata) {
      return failedUpdate(
        'Workspace is not initialized. Run `strikethroo init --harnesses <harnesses>` first.'
      );
    }
    harnesses = resolveInitHarnesses({
      explicit: options.harnesses,
      saved: existingMetadata.harnesses,
    }).harnesses.join(',');
  } catch (error) {
    return failedUpdate(errorMessage(error), toError(error));
  }

  console.log(chalk.bold.white('\nStrikethroo Update'));
  console.log(chalk.gray(DIVIDER));
  console.log(formatSectionHeader('Workspace Refresh'));

  const workspaceResult = await init({ ...options, harnesses, mode: 'update' });

  console.log(formatSectionHeader('Workflow Skills'));

  if (!workspaceResult.success) {
    console.error(chalk.red('✗ Workspace refresh failed. Skipping skills update.\n'));
    return {
      success: false,
      workspaceSuccess: false,
      skillsSuccess: false,
      message: workspaceResult.message,
      error: workspaceResult.error,
    };
  }

  const installerCommand = `${SKILLS_INSTALLER_EXECUTABLE} ${buildSkillsInstallerArgs().join(' ')}`;
  console.log(chalk.gray(`  Running: ${installerCommand}`));
  console.log(
    chalk.gray(
      '  The installer checks matching project and global skills. Incomplete installs keep the refreshed workspace.'
    )
  );
  console.log('');

  const installer = await runSkillsInstaller(path.resolve(baseDir));

  console.log('');
  console.log(chalk.bold('Update summary'));
  console.log(chalk.gray(DIVIDER));
  console.log(`  ${chalk.green('✓')} Workspace: refreshed`);
  console.log(
    `  ${installer.success ? chalk.green('✓') : chalk.red('✗')} Workflow skills: ${
      installer.success ? 'updated' : 'not updated'
    }`
  );

  if (!installer.success) {
    console.log('');
    console.log(
      chalk.yellow(
        'Skills update did not complete. Re-run `strikethroo update` after resolving the installer issue, or run:'
      )
    );
    console.log(chalk.gray(`  ${installerCommand}`));
  }

  console.log('');
  console.log(
    chalk.yellow(
      'Note: A running agent may still be using previous skill instructions. Start a fresh session after updating.'
    )
  );
  console.log('');

  return {
    success: installer.success,
    workspaceSuccess: true,
    skillsSuccess: installer.success,
    message: installer.success
      ? 'Strikethroo workspace and workflow skills updated successfully.'
      : 'Workspace refreshed, but workflow skills update did not complete.',
  };
}
