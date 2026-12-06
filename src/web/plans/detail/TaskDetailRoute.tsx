import { Fragment, useState, type ReactNode } from 'react';
import { Chrome, type ChromeTab } from '../../components/Chrome';
import { Chip } from '../../components/primitives';
import { NotFoundSurface, ResourceGate } from '../../components/StateSurface';
import { usePlanDetail, type PlanDetail, type Task } from '../../data/api';
import { useNavigate } from '../../router';
import { stripIdPrefix, splitTaskSections, unwrapRootDetails } from '../derive';
import { tasksById, toTickboxState } from '../tasks';
import { READER_META, ReaderColumn, Section } from './ReaderProse';

/** Chrome already shows the `# ` title, so the no-section fallback drops it. */
const stripLeadingTitle = (body: string): string => body.replace(/^\s*#[ \t]+[^\n]*(?:\r?\n)*/, '');

/** Only dependencies that exist in the plan link to their task. */
function Dependencies({ id, task, byId }: { id: string; task: Task; byId: Map<number, Task> }) {
  const navigate = useNavigate();
  const deps = task.dependencies ?? [];
  if (deps.length === 0) {
    return <span className="text-ink-3">none</span>;
  }
  return (
    <>
      {deps.map(depId =>
        byId.has(depId) ? (
          <Chip key={depId}>
            <span
              className="cursor-pointer"
              onClick={() => navigate(`/plans/${id}/tasks/${depId}`)}
            >
              #{depId}
            </span>
          </Chip>
        ) : (
          <Chip key={depId}>#{depId}</Chip>
        )
      )}
    </>
  );
}

function TaskMeta({ id, task, byId }: { id: string; task: Task; byId: Map<number, Task> }) {
  const skills = task.skills ?? [];
  const items: ReactNode[] = [];
  if (task.group) {
    items.push(
      <span className="inline-flex items-center gap-1.5">
        group <Chip>{task.group}</Chip>
      </span>
    );
  }
  if (skills.length > 0) {
    items.push(
      <span className="inline-flex items-center gap-1.5">
        skills
        {skills.map(skill => (
          <Chip key={skill}>{skill}</Chip>
        ))}
      </span>
    );
  }
  items.push(
    <span className="inline-flex items-center gap-1.5">
      deps <Dependencies id={id} task={task} byId={byId} />
    </span>
  );

  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-3.5 gap-y-1 font-mono text-sm text-ink-3 [&>*]:whitespace-nowrap">
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && <span>·</span>}
          {item}
        </Fragment>
      ))}
    </div>
  );
}

function LoadedRoute({ id, taskId, detail }: { id: string; taskId: string; detail: PlanDetail }) {
  const [activeTab, setActiveTab] = useState(0);
  const slug = stripIdPrefix(detail.name);
  const numericId = Number(taskId);
  const task = Number.isInteger(numericId) ? detail.tasks.find(t => t.id === numericId) : undefined;

  if (!task) {
    return (
      <>
        <Chrome
          title="Task not found"
          crumbs={['Plans', { label: slug, href: `/plans/${id}` }, 'tasks', taskId]}
        />
        <NotFoundSurface>
          No task <strong className="text-ink-2">{taskId}</strong> exists in this plan.
        </NotFoundSurface>
      </>
    );
  }

  const byId = tasksById(detail.tasks);
  const sections = task.sections ?? [];
  const { bodySections, notesSections } = splitTaskSections(sections);
  const hasNotes = notesSections.length > 0;
  const tabs: ChromeTab[] = hasNotes ? ['Task', 'Implementation Notes'] : ['Task'];

  // The tab label names the notes section, so only its heading is dropped.
  const notesForDisplay = notesSections.map((section, i) =>
    i === 0 ? { heading: '', content: unwrapRootDetails(section.content) } : section
  );

  // A body with prose but no `##` headings renders as one untitled section.
  const fallbackBody = stripLeadingTitle(task.body ?? '');
  const isEmpty = sections.length === 0 && fallbackBody.trim().length === 0;
  const renderSections =
    sections.length === 0
      ? [{ heading: '', content: fallbackBody }]
      : hasNotes && activeTab === 1
        ? notesForDisplay
        : bodySections;

  const isDone = toTickboxState(task.status) === 'done';
  const titleNode = isDone ? (
    <span className="text-ink-3 line-through">{task.name}</span>
  ) : (
    task.name
  );

  return (
    <>
      <Chrome
        title={titleNode}
        crumbs={['Plans', { label: slug, href: `/plans/${id}` }, 'tasks', task.name]}
        tabs={tabs}
        activeTab={activeTab}
        onTabSelect={setActiveTab}
      />
      <ReaderColumn>
        <TaskMeta id={id} task={task} byId={byId} />
        {isEmpty ? (
          <p className={READER_META}>This task has no description.</p>
        ) : (
          renderSections.map((section, i) => <Section key={i} section={section} />)
        )}
      </ReaderColumn>
    </>
  );
}

export function TaskDetailRoute({ id, taskId }: { id: string; taskId: string }) {
  return (
    <ResourceGate resource={usePlanDetail(id)} loadingLabel={`Loading plan ${id}…`}>
      {detail => <LoadedRoute id={id} taskId={taskId} detail={detail} />}
    </ResourceGate>
  );
}
