import { findStrikethrooRoot } from './shared/root';
import { getAllPlans } from './shared/plan-scan';
import { _classifyPlanInput, resolvePlan } from './shared/plan-resolve';
import { hasExecutionBlueprint } from './shared/blueprint-parse';
import { countTaskFiles, validateTaskComplexityScores } from './shared/task-scan';

interface ValidationResult {
  planFile: string;
  planDir: string;
  strikethrooRoot: string;
  planId: number;
  taskCount: number;
  blueprintExists: 'yes' | 'no';
  complexityScoresValid: 'yes' | 'no';
  invalidComplexityTasks: string;
}

const VALID_FIELDS: ReadonlyArray<keyof ValidationResult> = [
  'planFile',
  'planDir',
  'taskCount',
  'blueprintExists',
  'strikethrooRoot',
  'planId',
  'complexityScoresValid',
  'invalidComplexityTasks',
];

const usage = (): void => {
  const lines = [
    'Plan ID or absolute path is required',
    '',
    'Usage: node validate-plan-blueprint.cjs <plan-id-or-path> [field-name]',
    '',
    'Examples:',
    '  node validate-plan-blueprint.cjs 47',
    '  node validate-plan-blueprint.cjs /path/to/plan.md',
    '  node validate-plan-blueprint.cjs 47 planFile',
    '  node validate-plan-blueprint.cjs 47 blueprintExists',
  ];
  lines.forEach(l => process.stderr.write(`[ERROR] ${l}\n`));
};

const listAvailablePlans = (startPath: string): string[] => {
  const tmRoot = findStrikethrooRoot(startPath);
  if (!tmRoot) return [];
  const plans = getAllPlans(tmRoot);
  return plans
    .map(p => p.name)
    .sort((a, b) => {
      const [aId, bId] = [a, b].map(name => /^(\d+)--/.exec(name)?.[1]);
      return aId && bId ? parseInt(aId, 10) - parseInt(bId, 10) : 0;
    });
};

const main = (): void => {
  const inputId = process.argv[2];
  const fieldName = process.argv[3];

  if (!inputId) {
    usage();
    process.exit(1);
  }

  // The same classifier `resolvePlan` uses, so a Windows path is not rejected early.
  if (_classifyPlanInput(inputId).kind === 'invalid') {
    process.stderr.write(`[ERROR] Invalid plan ID: "${inputId}" is not a valid number\n`);
    process.exit(1);
  }

  const resolved = resolvePlan(inputId);
  if (!resolved) {
    process.stderr.write(`[ERROR] Plan ID ${inputId} not found or invalid\n`);
    process.stderr.write('[ERROR] \n');
    const available = listAvailablePlans(process.cwd());
    if (available.length > 0) {
      process.stderr.write('[ERROR] Available plans:\n');
      available.forEach(name => process.stderr.write(`[ERROR]   ${name}\n`));
    }
    process.exit(1);
  }

  const invalidComplexity = validateTaskComplexityScores(resolved.planDir);
  const result: ValidationResult = {
    planFile: resolved.planFile,
    planDir: resolved.planDir,
    strikethrooRoot: resolved.strikethrooRoot,
    planId: resolved.planId,
    taskCount: countTaskFiles(resolved.planDir),
    blueprintExists: hasExecutionBlueprint(resolved.planFile) ? 'yes' : 'no',
    complexityScoresValid: invalidComplexity.length === 0 ? 'yes' : 'no',
    invalidComplexityTasks: invalidComplexity.join('; '),
  };

  if (fieldName) {
    if (!VALID_FIELDS.includes(fieldName as keyof ValidationResult)) {
      process.stderr.write(`[ERROR] Invalid field name: ${fieldName}\n`);
      process.stderr.write(`[ERROR] Valid fields: ${VALID_FIELDS.join(', ')}\n`);
      process.exit(1);
    }
    const value = result[fieldName as keyof ValidationResult];
    process.stdout.write(`${String(value)}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
  process.exit(0);
};

if (require.main === module) {
  main();
}
