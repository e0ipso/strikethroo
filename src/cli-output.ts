/** Terminal formatting shared by the CLI commands. */

import chalk from 'chalk';

export const DIVIDER = '─'.repeat(80);

export function formatSectionHeader(title: string): string {
  return `\n${chalk.cyan.bold(title)}\n${chalk.cyan(DIVIDER)}\n`;
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
