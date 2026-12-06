import * as path from 'path';
import { execGit, isGitRepository } from './shared/git-utils';
import { resolvePlan } from './shared/plan-resolve';
import { printError, printSuccess, printWarning } from './shared/console-output';

const _getUncommittedChangesOutsideWorkspace = (): string | null =>
  execGit(['status', '--porcelain', '--', ':(top)', ':(top,exclude).ai/strikethroo']);

const _branchExists = (branchName: string): boolean => {
  const localMatch = execGit(['branch', '--list', branchName]);
  if (localMatch) {
    const names = localMatch
      .split('\n')
      .map(b => b.trim().replace(/^\*\s*/, ''))
      .filter(Boolean);
    if (names.includes(branchName)) return true;
  }

  // execGit trims, so an empty listing is ''.
  return !!execGit(['branch', '-r', '--list', `origin/${branchName}`]);
};

const _sanitizeBranchName = (planName: string): string =>
  planName
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 60);

const _extractPlanName = (planDir: string): string => {
  const dirName = path.basename(planDir);
  return dirName.match(/^\d+--(.+)$/)?.[1] || dirName;
};

const main = (startPath: string = process.cwd()): void => {
  if (process.argv.length < 3) {
    printError('Missing plan ID argument');
    console.log('Usage: node create-feature-branch.cjs <plan-id-or-path>');
    console.log('Example: node create-feature-branch.cjs 58');
    process.exit(1);
  }

  const inputId = process.argv[2]!;

  if (!isGitRepository()) {
    printWarning('Not a git repository');
    console.log('Proceeding without creating a new branch');
    process.exit(0);
  }

  const resolved = resolvePlan(inputId, startPath);

  if (!resolved) {
    printError(`Plan "${inputId}" not found or invalid`);
    process.exit(1);
  }

  const { planDir, planId } = resolved;
  console.log(`Found plan: ${path.basename(planDir)}`);

  const currentBranch = execGit(['rev-parse', '--abbrev-ref', 'HEAD']);

  if (!currentBranch) {
    printError('Could not determine current git branch');
    process.exit(1);
  }

  if (currentBranch !== 'main' && currentBranch !== 'master') {
    printWarning(`Not on main/master branch (current: ${currentBranch})`);
    console.log('Proceeding without creating a new branch');
    process.exit(0);
  }

  const outsideWorkspaceStatus = _getUncommittedChangesOutsideWorkspace();
  if (outsideWorkspaceStatus === null) {
    printError('Could not inspect git status; branch creation has been blocked');
    process.exit(1);
  }

  if (outsideWorkspaceStatus.length > 0) {
    printError('Uncommitted changes detected outside .ai/strikethroo');
    console.log('Commit or stash changes outside .ai/strikethroo before creating a feature branch');
    process.exit(1);
  }

  const planName = _extractPlanName(planDir);
  const sanitizedName = _sanitizeBranchName(planName);
  const branchName = `feature/${planId}--${sanitizedName}`;

  if (_branchExists(branchName)) {
    if (currentBranch === branchName) {
      printSuccess(`Already on branch: ${branchName}`);
      process.exit(0);
    }

    printWarning(`Branch "${branchName}" already exists`);
    const checkoutResult = execGit(['checkout', branchName]);
    if (checkoutResult === null) {
      printError(`Failed to checkout branch "${branchName}"`);
      process.exit(1);
    }
    printSuccess(`Switched to existing branch: ${branchName}`);
    process.exit(0);
  }

  const createResult = execGit(['checkout', '-b', branchName]);

  if (createResult === null) {
    printError(`Failed to create branch "${branchName}"`);
    process.exit(1);
  }

  printSuccess(`Created and switched to branch: ${branchName}`);
  process.exit(0);
};

if (require.main === module) {
  main();
}

export { _sanitizeBranchName, _extractPlanName };
