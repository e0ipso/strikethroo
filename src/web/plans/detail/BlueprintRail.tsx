import type { Phase, Task } from '../../data/api';
import { phaseTasks, taskNavProps, tasksById, toTickboxState } from '../tasks';
import { useNavigate } from '../../router';
import { Chip, LABEL } from '../../components/primitives';
import { cn } from '../../vendor/utils/cn';

/** `planId` is the plan's composite `name`. */
export function BlueprintRail({
  planId,
  phases,
  tasks,
}: {
  planId: string;
  phases: Phase[];
  tasks: Task[];
}) {
  const navigate = useNavigate();
  const byId = tasksById(tasks);

  return (
    <div
      data-testid="blueprint-rail"
      className="flex h-full flex-col gap-1.5 border-l border-border bg-cream-mid px-4 py-4"
    >
      <div className={cn(LABEL, 'mb-2')}>Execution blueprint</div>

      {phases.map(phase => (
        <div
          key={phase.index}
          data-testid="rail-phase"
          className="mb-1.5 rounded-card border border-border-soft bg-cream px-3 pb-1 pt-2.5 dark:shadow-sm"
        >
          <div className="mb-0.5 flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border bg-cream-mid font-display text-sm font-bold text-ink">
              {phase.index}
            </span>
            <span className="flex-1 font-display text-base font-bold leading-tight text-ink">
              {phase.name ?? `Phase ${phase.index}`}
            </span>
          </div>
          <div className="pb-1.5 font-mono text-xs text-ink-3">
            {phase.parallel ? '⇉ parallel' : '→ sequential'} · {phase.taskIds.length} tasks
          </div>

          {phaseTasks(phase, byId).map(task => {
            const isDone = toTickboxState(task.status) === 'done';
            const nav = taskNavProps(planId, task.id, navigate);
            return (
              <div
                key={task.id}
                data-testid="rail-task"
                className={cn(
                  'flex gap-2 border-t border-border-soft px-1 py-1.5',
                  nav && 'cursor-pointer rounded hover:bg-cream'
                )}
                {...nav}
              >
                <span className="mt-px font-mono text-xs text-ink-3">
                  {String(task.id).padStart(2, '0')}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      'text-base font-medium leading-snug text-ink',
                      isDone && 'text-ink-3 line-through'
                    )}
                  >
                    {task.name}
                  </div>
                  {task.group && (
                    <div className="mt-px font-mono text-xs text-ink-3">{task.group}</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      <div className="mt-auto border-t border-border-soft pt-2.5 font-mono text-xs italic leading-normal text-ink-3">
        Multiple tasks in a parallel phase can be in <Chip>doing</Chip> at once.
      </div>
    </div>
  );
}
