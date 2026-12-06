import * as path from 'path';
import { resolvePlan } from './shared/plan-resolve';
import { inspectTaskReadiness } from './shared/task-file';
import { printError, printSuccess, printWarning } from './shared/console-output';

const _main = (startPath: string = process.cwd()) => {
  if (process.argv.length !== 4) {
    printError('Invalid number of arguments');
    console.log('Usage: node check-task-dependencies.cjs <plan-id-or-path> <task-id>');
    console.log('Example: node check-task-dependencies.cjs 16 03');
    process.exit(1);
  }

  const inputId = process.argv[2];
  const taskId = process.argv[3];

  if (!inputId || !taskId) {
    printError('Invalid arguments');
    process.exit(1);
  }

  const resolved = resolvePlan(inputId, startPath);

  if (!resolved) {
    printError(`Plan "${inputId}" not found or invalid`);
    process.exit(1);
  }

  const { planDir, planId } = resolved;
  console.log(`Found plan directory: ${planDir}`);

  const { taskFile, dependencies, issues } = inspectTaskReadiness(planDir, taskId);

  if (!taskFile) {
    printError(`Task with ID ${taskId} not found in plan ${planId}`);
    process.exit(1);
  }

  console.log(`Checking task: ${path.basename(taskFile)}`);
  console.log('');

  const dependencyIssues = issues.filter(issue => issue.kind === 'unresolved-dependency');
  const blockingIssues = issues.filter(issue => issue.kind !== 'unresolved-dependency');

  if (blockingIssues.length > 0) {
    blockingIssues.forEach(issue => printError(issue.detail));
    process.exit(1);
  }

  if (dependencies.length === 0) {
    printSuccess('Task has no dependencies - ready to execute!');
    process.exit(0);
  }

  console.log('Task dependencies found:');
  dependencies.forEach(dependency => console.log(`  - Task ${dependency.taskId}`));
  console.log('');

  console.log('Checking dependency status...');
  console.log('');

  let resolvedCount = 0;
  for (const { taskId: depId, status: depStatus } of dependencies) {
    if (depStatus === 'completed') {
      printSuccess(`Task ${depId} - Status: completed ✓`);
      resolvedCount++;
    } else {
      printWarning(`Task ${depId} - Status: ${depStatus ?? 'unknown'} ✗`);
    }
  }

  console.log('');
  console.log('=========================================');
  console.log('Dependency Check Summary');
  console.log('=========================================');
  console.log(`Total dependencies: ${dependencies.length}`);
  console.log(`Resolved: ${resolvedCount}`);
  console.log(`Unresolved: ${dependencies.length - resolvedCount}`);
  console.log('');

  if (dependencyIssues.length === 0) {
    printSuccess(`All dependencies are resolved! Task ${taskId} is ready to execute.`);
    process.exit(0);
  }

  printError(`Task ${taskId} has unresolved dependencies:`);
  dependencyIssues.forEach(issue => console.log(issue.detail));
  console.log('Please complete the dependencies before executing this task.');
  process.exit(1);
};

if (require.main === module) {
  _main();
}
