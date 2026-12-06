/** Conflict prompts: a unified diff and a decision per conflicting file. */

import inquirer from 'inquirer';
import { createTwoFilesPatch } from 'diff';
import chalk from 'chalk';
import { FileConflict, ConflictResolution } from './types';
import { NO_RECORDED_BASELINE } from './conflict-detector';

function isUntracked(conflict: FileConflict): boolean {
  return conflict.originalHash === NO_RECORDED_BASELINE;
}

function describeNonInteractiveRefusal(conflicts: FileConflict[]): string {
  const untracked = conflicts.filter(isUntracked);
  const lines = [
    `${conflicts.length} file(s) differ from the incoming version and need a decision, but ` +
      'standard input is not an interactive terminal so none can be asked:',
    ...conflicts.map(
      conflict => `  ${conflict.relativePath}${isUntracked(conflict) ? ' (not tracked)' : ''}`
    ),
  ];
  if (untracked.length > 0) {
    lines.push(
      `${untracked.length} of them have no recorded baseline in .init-metadata.json, so the metadata ` +
        'cannot be trusted to tell a customization from a stale copy.'
    );
  }
  lines.push(
    'Re-run in a terminal to decide per file, pass --force to overwrite every conflicting ' +
      'file with the incoming version, or pass --ignore to keep every local copy.'
  );
  return lines.join('\n');
}

function colorDiffLine(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return chalk.bold(line);
  if (line.startsWith('+')) return chalk.green(line);
  if (line.startsWith('-')) return chalk.red(line);
  if (line.startsWith('@@')) return chalk.cyan(line);
  return line;
}

function generateDiff(relativePath: string, localContent: string, incomingContent: string): string {
  const diff = createTwoFilesPatch(
    `${relativePath} (your version)`,
    `${relativePath} (new version)`,
    localContent,
    incomingContent,
    '',
    '',
    { context: 3 }
  );
  return diff.split('\n').map(colorDiffLine).join('\n');
}

/** The diff runs from the replaced local file, so its removed lines are the changes to re-apply. */
export function showReplacedLocalChangesDiff(
  relativePath: string,
  localContent: string,
  incomingContent: string
): void {
  console.log('');
  console.log(chalk.bold.yellow(`⚠️  ${relativePath} had local changes and was updated`));
  console.log('');
  console.log(
    chalk.yellow(
      'Strikethroo must keep this file current. Re-apply the lines you still need from the ' +
        'diff below.'
    )
  );
  console.log('');
  console.log(generateDiff(relativePath, localContent, incomingContent));
  console.log('');
}

/** @param remainingCount - Conflicts left after this one */
export async function promptForResolution(
  conflict: FileConflict,
  remainingCount: number
): Promise<ConflictResolution> {
  console.log('');
  console.log(chalk.bold.yellow('⚠️  File Conflict Detected'));
  console.log('');
  if (isUntracked(conflict)) {
    console.log(
      chalk.bold(
        `File: ${chalk.cyan(conflict.relativePath)} is not tracked in .init-metadata.json.`
      )
    );
    console.log(
      chalk.yellow(
        'There is no record of what Strikethroo last wrote here, and the file differs from the ' +
          'incoming version. It will be lost if you overwrite it.'
      )
    );
  } else {
    console.log(
      chalk.bold(`File: ${chalk.cyan(conflict.relativePath)} has been modified since last init.`)
    );
    console.log(
      chalk.yellow('Your changes will be lost if you choose to overwrite with the new version.')
    );
  }
  console.log('');

  console.log(
    generateDiff(conflict.relativePath, conflict.userFileContent, conflict.newFileContent)
  );
  console.log('');

  const choices: { name: string; value: ConflictResolution }[] = [
    {
      name: isUntracked(conflict)
        ? 'Keep the existing file (skip update)'
        : 'Keep my changes (skip update)',
      value: 'keep',
    },
    {
      name: 'Overwrite with new version',
      value: 'overwrite',
    },
  ];

  if (remainingCount > 0) {
    choices.push(
      {
        name: `Keep my changes for all remaining conflicts (${remainingCount + 1} files)`,
        value: 'keep-all',
      },
      {
        name: `Overwrite all remaining conflicts (${remainingCount + 1} files)`,
        value: 'overwrite-all',
      }
    );
  }

  const answer = await inquirer.prompt<{ resolution: ConflictResolution }>([
    {
      type: 'list',
      name: 'resolution',
      message: 'What would you like to do?',
      choices,
    },
  ]);

  return answer.resolution;
}

/**
 * @returns `keep` or `overwrite` by relative path
 * @throws Error when conflicts exist and stdin is not a TTY, before any prompt
 *   renders; the caller fails the refresh with nothing written
 */
export async function promptForConflicts(
  conflicts: FileConflict[]
): Promise<Map<string, ConflictResolution>> {
  if (conflicts.length > 0 && !process.stdin.isTTY) {
    throw new Error(describeNonInteractiveRefusal(conflicts));
  }

  const resolutions = new Map<string, ConflictResolution>();
  let batchResolution: ConflictResolution | undefined;

  for (const [index, conflict] of conflicts.entries()) {
    const answer =
      batchResolution ?? (await promptForResolution(conflict, conflicts.length - index - 1));
    if (answer === 'keep-all') {
      batchResolution = 'keep';
    } else if (answer === 'overwrite-all') {
      batchResolution = 'overwrite';
    }
    resolutions.set(conflict.relativePath, batchResolution ?? answer);
  }

  return resolutions;
}
