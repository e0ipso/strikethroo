/** Per-plan derivation for the viewer: tasks, lifecycle state, and phases. Read-only. */

import * as fs from 'fs';
import * as path from 'path';
import {
  parseFrontmatter,
  extractBody,
  extractTitle,
  sectionBody,
  type MarkdownSection,
  type ParsedFrontmatter,
} from './markdown';
import { parseBlueprintPhases, type BlueprintPhase } from '../skill-scripts/shared/blueprint-parse';

export interface Task {
  id: number | undefined;
  /** First `# ` heading, else the filename. */
  name: string;
  group: string | undefined;
  complexity_score: number | undefined;
  dependencies: number[];
  status: string | undefined;
  skills: string[];
  /** Basename. */
  file: string;
  body: string;
  sections: MarkdownSection[];
}

export type TaskMeta = Pick<Task, 'id' | 'dependencies' | 'status'>;

export type PlanState = 'drafted' | 'ready' | 'doing' | 'done';

export interface DerivedState {
  state: PlanState;
  done: number;
  total: number;
}

export interface Phase extends BlueprintPhase {
  parallel: boolean;
}

const STATUS_DONE = 'completed';
const STATUS_NOT_STARTED = 'pending';

interface TaskSource {
  file: string;
  fm: ParsedFrontmatter;
  content: string;
}

/** `tasks/*.md` in name order; a missing dir or unreadable file is skipped. */
const readTaskSources = (planDir: string): TaskSource[] => {
  const tasksDir = path.join(planDir, 'tasks');
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tasksDir, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries
    .filter(e => e.isFile() && e.name.endsWith('.md'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(e => {
      let content: string;
      try {
        content = fs.readFileSync(path.join(tasksDir, e.name), 'utf8');
      } catch {
        return [];
      }
      return [{ file: e.name, fm: parseFrontmatter(content), content }];
    });
};

const numericDependencies = (fm: ParsedFrontmatter): number[] =>
  fm.dependencies
    .map(d => (typeof d === 'number' ? d : parseInt(d, 10)))
    .filter((d): d is number => !Number.isNaN(d));

export const scanTasks = (planDir: string): Task[] =>
  readTaskSources(planDir).map(({ file, fm, content }) => {
    const body = extractBody(content);
    return {
      id: fm.id,
      name: extractTitle(body) ?? file.replace(/\.md$/, ''),
      group: fm.group,
      complexity_score: fm.complexity_score,
      dependencies: numericDependencies(fm),
      status: fm.status,
      skills: fm.skills,
      file,
      body,
      sections: sectionBody(body).sections,
    };
  });

/** Frontmatter only, which keeps `/api/plans` cheap. */
export const scanTaskMeta = (planDir: string): TaskMeta[] =>
  readTaskSources(planDir).map(({ fm }) => ({
    id: fm.id,
    dependencies: numericDependencies(fm),
    status: fm.status,
  }));

/** Any status other than `pending`, unknown values included, counts as started. */
export const deriveState = (tasks: readonly TaskMeta[]): DerivedState => {
  const total = tasks.length;
  const done = tasks.filter(task => task.status === STATUS_DONE).length;
  const started = tasks.filter(task => task.status !== STATUS_NOT_STARTED).length;
  const state: PlanState =
    total === 0 ? 'drafted' : done === total ? 'done' : started === 0 ? 'ready' : 'doing';
  return { state, done, total };
};

/**
 * The no-blueprint fallback: tasks whose in-plan dependencies are emitted form
 * the next phase. A cycle makes no progress, so the rest become one last phase.
 */
export const inferPhases = (tasks: readonly TaskMeta[]): Phase[] => {
  const withIds = tasks.filter((t): t is TaskMeta & { id: number } => typeof t.id === 'number');
  if (withIds.length === 0) return [];

  const idSet = new Set(withIds.map(t => t.id));
  const emitted = new Set<number>();
  const phases: Phase[] = [];
  let remaining = [...withIds];

  while (remaining.length > 0) {
    const ready = remaining.filter(t =>
      t.dependencies.every(dep => !idSet.has(dep) || emitted.has(dep))
    );

    const batch = ready.length > 0 ? ready : remaining;
    const taskIds = batch.map(t => t.id);
    phases.push({
      index: phases.length + 1,
      taskIds,
      parallel: taskIds.length > 1,
    });
    for (const id of taskIds) emitted.add(id);
    remaining = remaining.filter(t => !emitted.has(t.id));
  }

  return phases;
};

export const resolvePhases = (planBody: string, tasks: readonly TaskMeta[]): Phase[] => {
  const fromBlueprint = parseBlueprintPhases(planBody);
  if (fromBlueprint?.length) {
    return fromBlueprint.map(phase => ({ ...phase, parallel: phase.taskIds.length > 1 }));
  }
  return inferPhases(tasks);
};
