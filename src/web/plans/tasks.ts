import type { KeyboardEvent } from 'react';
import type { Phase, Task } from '../data/api';
import type { TickboxState } from '../components/primitives';

/** Mirrors the server's classifier in src/serve/derivation.ts. */
export function toTickboxState(status: string | undefined): TickboxState {
  if (status === 'completed') return 'done';
  if (status === 'pending' || status === undefined) return 'todo';
  return 'doing';
}

/** `planName` comes from the route, never `window.location`. A task without an id stays inert. */
export function taskNavProps(
  planName: string,
  taskId: number | undefined,
  navigate: (path: string) => void
) {
  if (typeof taskId !== 'number') return null;
  const go = () => navigate(`/plans/${encodeURIComponent(planName)}/tasks/${taskId}`);
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: go,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        go();
      }
    },
  };
}

export function tasksById(tasks: readonly Task[]): Map<number, Task> {
  return new Map(tasks.map(t => [t.id, t]));
}

/** The phase's tasks that exist in the plan, in phase order. */
export const phaseTasks = (phase: Phase, byId: Map<number, Task>): Task[] =>
  phase.taskIds.map(id => byId.get(id)).filter((t): t is Task => t != null);

/** All done → done, all todo (or no resolvable tasks) → todo, otherwise doing. */
export function phaseStateOf(phase: Phase, byId: Map<number, Task>): TickboxState {
  const states = phaseTasks(phase, byId).map(t => toTickboxState(t.status));
  if (states.length === 0) return 'todo';
  if (states.every(s => s === 'done')) return 'done';
  if (states.every(s => s === 'todo')) return 'todo';
  return 'doing';
}

export function tally(tasks: readonly Task[]): Record<TickboxState, number> & { total: number } {
  const result = { done: 0, doing: 0, todo: 0, total: tasks.length };
  for (const task of tasks) result[toTickboxState(task.status)] += 1;
  return result;
}
