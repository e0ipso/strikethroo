/**
 * Dependency-graph, blueprint, and id checks. Only `plans/` is checked, since
 * archived plans are immutable history; `archive/` joins only the plan-id
 * uniqueness check. Nothing else detects cycles, which otherwise show up as an
 * undiagnosed "phase not ready" stall, so the finding names the task ids.
 */

import * as fs from 'fs';
import * as path from 'path';
import { extractBody } from '../serve/markdown';
import { listEntries } from './strict-pass';
import { scanTasks, type Task } from '../serve/derivation';
import { parseBlueprintPhases } from '../skill-scripts/shared/blueprint-parse';
import { getAllPlans } from '../skill-scripts/shared/plan-scan';
import { Finding } from './types';

/** The id notion `findTaskFile` uses. */
const FILENAME_PREFIX_RE = /^(\d+)--/;

interface PlanContext {
  name: string;
  /** Workspace-relative. */
  relDir: string;
  relPlanFile: string | undefined;
  /** Empty when no plan file was found. */
  body: string;
  tasks: Task[];
}

const byNumber = (a: number, b: number): number => a - b;
const byText = (a: string, b: string): number => a.localeCompare(b);

/** The first `plan-*.md`, else the first `*.md`, in sorted order. */
const findPlanFile = (planDir: string): string | undefined => {
  const names = listEntries(planDir, 'file')
    .filter(name => name.endsWith('.md'))
    .sort(byText);
  return names.find(name => name.startsWith('plan-')) ?? names[0];
};

const collectPlans = (root: string): PlanContext[] =>
  listEntries(path.join(root, 'plans'), 'directory')
    .sort(byText)
    .map(name => {
      const planDir = path.join(root, 'plans', name);
      const planFile = findPlanFile(planDir);
      let body = '';
      if (planFile !== undefined) {
        try {
          body = extractBody(fs.readFileSync(path.join(planDir, planFile), 'utf8'));
        } catch {
          // An unreadable plan file reads as empty.
        }
      }
      return {
        name,
        relDir: path.join('plans', name),
        relPlanFile: planFile === undefined ? undefined : path.join('plans', name, planFile),
        body,
        tasks: scanTasks(planDir),
      };
    });

const filenameId = (file: string): number | undefined => {
  const digits = FILENAME_PREFIX_RE.exec(file)?.[1];
  return digits === undefined ? undefined : parseInt(digits, 10);
};

/** Frontmatter id first; the filename prefix keeps a task with broken frontmatter in play. */
const effectiveId = (task: Task): number | undefined => task.id ?? filenameId(task.file);

const notionIds = (task: Task): number[] => {
  const ids: number[] = [];
  if (typeof task.id === 'number') ids.push(task.id);
  const fromName = filenameId(task.file);
  if (fromName !== undefined && !ids.includes(fromName)) ids.push(fromName);
  return ids;
};

/**
 * A reference resolves if any notion matches, so an id disagreement is reported
 * once, by `identity/task-id-mismatch`, not again by the dependency and
 * blueprint checks.
 */
const resolvableIds = (tasks: Task[]): Set<number> => new Set(tasks.flatMap(notionIds));

/** Rotates the smallest id first, so two DFS entries into one cycle give one finding. */
const cycleKey = (cycle: number[]): string => {
  const pivot = cycle.indexOf(Math.min(...cycle));
  return [...cycle.slice(pivot), ...cycle.slice(0, pivot)].join('>');
};

/** Colouring DFS; the grey stack slice names the cycle's members. */
const findCycles = (edges: Map<number, number[]>): number[][] => {
  const GREY = 1;
  const BLACK = 2;
  const colour = new Map<number, number>();
  const stack: number[] = [];
  const cycles: number[][] = [];
  const seen = new Set<string>();

  const visit = (id: number): void => {
    colour.set(id, GREY);
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      const state = colour.get(next);
      if (state === undefined) {
        visit(next);
      } else if (state === GREY) {
        // Grey means on the stack, so `indexOf` always finds it.
        const cycle = stack.slice(stack.indexOf(next));
        const key = cycleKey(cycle);
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    colour.set(id, BLACK);
  };

  for (const id of [...edges.keys()].sort(byNumber)) {
    if (colour.get(id) === undefined) visit(id);
  }
  return cycles;
};

const dependencyFindings = (plan: PlanContext): Finding[] => {
  const findings: Finding[] = [];
  const known = resolvableIds(plan.tasks);

  for (const task of plan.tasks) {
    const id = effectiveId(task);
    const label = id === undefined ? task.file : `task ${id} (${task.file})`;
    for (const dep of [...new Set(task.dependencies)].sort(byNumber)) {
      if (known.has(dep)) continue;
      findings.push({
        check: 'graph/dangling-dependency',
        path: path.join(plan.relDir, 'tasks', task.file),
        message: `Plan "${plan.name}": ${label} declares a dependency on task ${dep}, but no task file in that plan carries that id under any notion (frontmatter id or filename prefix). Remove the dependency or add the missing task.`,
      });
    }
  }

  // Frontmatter ids only: the notion `inferPhases` traverses, where a cycle stalls.
  const graphIds = new Set(
    plan.tasks.map(task => task.id).filter((id): id is number => typeof id === 'number')
  );
  const edges = new Map<number, number[]>();
  for (const task of plan.tasks) {
    if (typeof task.id !== 'number') continue;
    const outgoing = [...new Set(task.dependencies)]
      .filter(dep => graphIds.has(dep))
      .sort(byNumber);
    edges.set(task.id, [...(edges.get(task.id) ?? []), ...outgoing]);
  }

  for (const cycle of findCycles(edges)) {
    const members = [...new Set(cycle)].sort(byNumber);
    const trail = [...cycle, cycle[0]].join(' -> ');
    const detail =
      members.length === 1
        ? `task ${members[0]} depends on itself`
        : `tasks ${members.join(', ')} (${trail})`;
    findings.push({
      check: 'graph/dependency-cycle',
      path: plan.relDir,
      message: `Plan "${plan.name}" has a dependency cycle: ${detail}. No phase ordering satisfies it, so these tasks can never become ready. Break the cycle by dropping one of the dependencies.`,
    });
  }

  return findings;
};

const blueprintFindings = (plan: PlanContext): Finding[] => {
  const phases = parseBlueprintPhases(plan.body);
  // A drafted plan legitimately has no blueprint.
  if (!phases?.length) return [];

  const findings: Finding[] = [];
  const known = resolvableIds(plan.tasks);
  const scheduled = new Set<number>();
  const planFileLabel = plan.relPlanFile ?? plan.relDir;

  for (const phase of phases) {
    const phaseLabel =
      phase.name === undefined ? `phase ${phase.index}` : `phase ${phase.index} ("${phase.name}")`;
    for (const id of phase.taskIds) {
      scheduled.add(id);
      if (known.has(id)) continue;
      const finding: Finding = {
        check: 'blueprint/reference-unresolved',
        message: `Plan "${plan.name}": the Execution Blueprint's ${phaseLabel} references task ${id}, but no file in ${path.join(plan.relDir, 'tasks')} carries that id. Either the task file is missing, or this is a false positive: the shared blueprint parser treats the first "Task NN" in any bulleted line as a phase assignment, so a bullet whose prose merely mentions "Task ${id}" reads as a reference — reword that bullet if so.`,
      };
      if (plan.relPlanFile !== undefined) finding.path = plan.relPlanFile;
      findings.push(finding);
    }
  }

  for (const task of plan.tasks) {
    const id = effectiveId(task);
    if (id === undefined) continue;
    // Any notion counts, as in `resolvableIds`.
    if (notionIds(task).some(notion => scheduled.has(notion))) continue;
    findings.push({
      check: 'blueprint/task-in-no-phase',
      path: path.join(plan.relDir, 'tasks', task.file),
      message: `Plan "${plan.name}": task ${id} (${task.file}) appears in no phase of the Execution Blueprint in ${planFileLabel}, so nothing will ever execute it. Add it to a phase or remove the file.`,
    });
  }

  return findings;
};

/** Ids claimed by two or more labels, sorted. */
const duplicateIds = (
  pairs: ReadonlyArray<readonly [number, string]>
): Array<[number, string[]]> => {
  const byId = new Map<number, string[]>();
  for (const [id, label] of pairs) byId.set(id, [...(byId.get(id) ?? []), label]);
  return [...byId.entries()]
    .filter(([, labels]) => labels.length > 1)
    .sort(([a], [b]) => byNumber(a, b))
    .map(([id, labels]) => [id, labels.sort(byText)]);
};

const taskIdentityFindings = (plan: PlanContext): Finding[] => {
  const findings: Finding[] = [];

  for (const task of plan.tasks) {
    const fromName = filenameId(task.file);
    if (task.id === undefined || fromName === undefined || task.id === fromName) continue;
    findings.push({
      check: 'identity/task-id-mismatch',
      path: path.join(plan.relDir, 'tasks', task.file),
      message: `Plan "${plan.name}": ${task.file} declares frontmatter id ${task.id} but its filename prefix is ${fromName}. The viewer and the dependency graph resolve tasks by frontmatter id while the execution path (\`findTaskFile\`) resolves by filename prefix, so the two consumers would pick different files. Make them agree.`,
    });
  }

  // Per plan only: task ids restart at 01 in every plan.
  const ids = plan.tasks.flatMap(task =>
    typeof task.id === 'number' ? [[task.id, task.file] as const] : []
  );
  for (const [id, files] of duplicateIds(ids)) {
    findings.push({
      check: 'identity/duplicate-task-id',
      path: plan.relDir,
      message: `Plan "${plan.name}" has ${files.length} task files declaring frontmatter id ${id}: ${files.join(', ')}. Task ids must be unique within a plan; dependencies on task ${id} are ambiguous until this is fixed.`,
    });
  }

  return findings;
};

const planIdFindings = (root: string): Finding[] =>
  duplicateIds(
    getAllPlans(root).map(entry => [entry.id, path.relative(root, entry.file)] as const)
  ).map(([id, files]) => ({
    check: 'identity/duplicate-plan-id',
    message: `Plan id ${id} is claimed by ${files.length} plans across plans/ and archive/: ${files.join(', ')}. Plan ids must be unique across both, since numbering continues when a plan is archived.`,
  }));

export function graphChecks(root: string): Finding[] {
  const plans = collectPlans(root);
  return [
    ...plans.flatMap(dependencyFindings),
    ...plans.flatMap(blueprintFindings),
    ...plans.flatMap(taskIdentityFindings),
    ...planIdFindings(root),
  ];
}
