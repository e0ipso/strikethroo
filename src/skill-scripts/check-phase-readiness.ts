import * as fs from 'fs';
import { parseBlueprintPhases } from './shared/blueprint-parse';
import { resolvePlan } from './shared/plan-resolve';
import { collectTaskReadinessIssues } from './shared/task-file';
import { printError, printSuccess } from './shared/console-output';

const main = (startPath: string = process.cwd()): void => {
  if (process.argv.length !== 4) {
    printError('Invalid number of arguments');
    console.log('Usage: node check-phase-readiness.cjs <plan-id-or-path> <phase-number>');
    console.log('Example: node check-phase-readiness.cjs 16 1');
    process.exit(1);
  }

  const inputId = process.argv[2]!;
  const phaseNumber = parseInt(process.argv[3]!, 10);
  if (Number.isNaN(phaseNumber) || phaseNumber < 1) {
    printError('Phase number must be a positive integer');
    process.exit(1);
  }

  const resolved = resolvePlan(inputId, startPath);
  if (!resolved) {
    printError(`Plan "${inputId}" not found or invalid`);
    process.exit(1);
  }

  const { planDir, planFile, planId } = resolved;
  const planBody = fs.readFileSync(planFile, 'utf8');
  const phases = parseBlueprintPhases(planBody);
  if (!phases || phases.length === 0) {
    printError('No Execution Blueprint section with phases found in plan');
    process.exit(1);
  }

  const phase = phases.find(p => p.index === phaseNumber);
  if (!phase) {
    printError(`Phase ${phaseNumber} not found in plan ${planId}`);
    process.exit(1);
  }

  console.log(`Checking phase ${phaseNumber} readiness for plan ${planId}`);
  if (phase.name) console.log(`Phase name: ${phase.name}`);
  if (phase.taskIds.length === 0) {
    printError(`Phase ${phaseNumber} has no tasks listed in the blueprint`);
    process.exit(1);
  }

  console.log(`Tasks in phase: ${phase.taskIds.join(', ')}`);
  console.log('');

  const allIssues = phase.taskIds.flatMap(taskId => collectTaskReadinessIssues(planDir, taskId));

  if (allIssues.length === 0) {
    printSuccess(`Phase ${phaseNumber} is ready to execute`);
    process.exit(0);
  }

  printError(`Phase ${phaseNumber} is not ready:`);
  allIssues.forEach(issue => console.log(`  - Task ${issue.taskId}: ${issue.detail}`));
  process.exit(1);
};

if (require.main === module) {
  main();
}
