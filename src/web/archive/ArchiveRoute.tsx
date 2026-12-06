import { useState, type ReactNode } from 'react';
import { Chrome } from '../components/Chrome';
import { Button, Chip, Icon } from '../components/primitives';
import { ResourceGate } from '../components/StateSurface';
import { usePlans, type PlanSummary } from '../data/api';
import { humanizeSlug, stripIdPrefix } from '../plans/derive';
import { useNavigate } from '../router';
import { sortRows, useTableSort } from '../data/sort';
import {
  archiveStats,
  byCreatedDesc,
  filterByDateRange,
  filterPlans,
  groupByMonth,
  highlight,
  type ArchivePlanView,
} from './helpers';

const BY_CREATED = { created: (row: ArchivePlanView) => row.created };

const COL_TPL = '46px 1fr 80px 90px 110px 110px';

const ARCHIVE_PATH = '.ai/strikethroo/archive/';

function ArchiveChrome({ right }: { right?: ReactNode }) {
  return (
    <Chrome title="Archive" crumbs={[{ label: 'workspace', href: '/' }, 'archive']} right={right} />
  );
}

function DateInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="date"
      value={value}
      onChange={e => onChange(e.target.value)}
      aria-label={label}
      className="cursor-pointer border-none bg-transparent font-sans text-inherit"
    />
  );
}

function ArchiveRow({ row, query }: { row: ArchivePlanView; query: string }) {
  const navigate = useNavigate();
  const phases = row.phaseCount;
  const open = () => navigate(`/plans/${encodeURIComponent(row.name)}`);
  return (
    <div
      data-testid="archive-row"
      className="grid cursor-pointer items-center gap-4 border-b border-border-soft px-7 py-3 hover:bg-cream-mid"
      style={{ gridTemplateColumns: COL_TPL }}
      onClick={open}
    >
      <span className="font-mono text-base font-semibold text-ink-2">{row.id}</span>
      <div className="min-w-0">
        <div className="overflow-hidden text-ellipsis whitespace-nowrap font-mono text-base font-medium text-ink">
          {highlight(row.title, query)}
        </div>
        <div className="mt-px overflow-hidden text-ellipsis whitespace-nowrap text-base text-ink-2">
          {highlight(row.summary, query)}
        </div>
      </div>
      <span className="font-mono text-xs text-ink-2">
        <strong className="text-done">{row.done}</strong>/{row.total}
      </span>
      <span className="font-mono text-xs text-ink-3">
        {phases} phase{phases === 1 ? '' : 's'}
      </span>
      <span className="font-mono text-xs text-ink-2">
        {row.created ? highlight(row.created, query) : '—'}
      </span>
      <div className="text-right">
        <span
          onClick={e => {
            e.stopPropagation();
            open();
          }}
        >
          <Button kind="outline" size="sm" icon="book">
            View
          </Button>
        </span>
      </div>
    </div>
  );
}

function ArchiveMonthGroups({
  rows,
  total,
  query,
}: {
  rows: ArchivePlanView[];
  total: number;
  query: string;
}) {
  const groups = groupByMonth(rows);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div
        className="grid items-center gap-4 border-b border-border bg-cream px-7 py-2.5 font-sans text-xs font-semibold uppercase text-ink-3"
        style={{ gridTemplateColumns: COL_TPL }}
      >
        {['id', 'plan', 'tasks', 'phases', 'created', ''].map(label => (
          <span key={label}>{label}</span>
        ))}
      </div>
      {total === 0 ? (
        <EmptyState title="No archived plans yet">
          Completed plans move to <strong>{ARCHIVE_PATH}</strong> automatically when every task is
          done.
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState
          title={
            <>
              No archived plans match <Chip>{query}</Chip>
            </>
          }
        >
          Try a shorter query, or search by slug or month.
        </EmptyState>
      ) : (
        groups.map(group => (
          <div key={group.month}>
            <div className="px-3 pt-2.5 pb-1.5 font-mono text-xs font-semibold uppercase text-ink-2">
              {group.label}
              <span className="font-normal text-ink-3"> · {group.plans.length}</span>
            </div>
            {group.plans.map(row => (
              <ArchiveRow key={row.id} row={row} query={query} />
            ))}
          </div>
        ))
      )}
    </div>
  );
}

function ArchiveScreen({ plans }: { plans: ArchivePlanView[] }) {
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const sort = useTableSort<'created'>({ key: 'created', dir: 'desc' });

  // The stats and count reflect the filtered rows.
  const rows = sortRows(
    filterByDateRange(filterPlans(plans, query), from, to),
    BY_CREATED,
    sort.state
  );
  const stats = archiveStats(rows);

  return (
    <>
      <ArchiveChrome
        right={
          <>
            <Button kind="ghost" size="sm" icon="sort" onClick={() => sort.toggle('created')}>
              Sort: created {sort.state.dir === 'desc' ? '↓' : '↑'}
            </Button>
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-cream px-2.5 py-1 font-sans text-sm font-medium text-ink ring-1 ring-border-strong"
              title="Filter archived plans by created date"
            >
              <Icon name="filter" size={13} style={{ marginLeft: -2 }} />
              <DateInput label="Created from" value={from} onChange={setFrom} />
              <span className="text-ink-3">→</span>
              <DateInput label="Created to" value={to} onChange={setTo} />
            </label>
          </>
        }
      />
      <div className="flex items-center justify-between gap-7 border-b border-border bg-cream px-7 py-4">
        <div className="relative flex max-w-xl flex-1 items-center gap-2.5 rounded-lg bg-cream-mid px-3.5 py-2.5 font-sans ring-1 ring-border-soft focus-within:bg-cream focus-within:ring-2 focus-within:ring-ink">
          <Icon name="search" size={15} style={{ color: 'var(--color-ink-3)' }} />
          <input
            className="min-w-0 flex-1 border-none bg-transparent font-sans text-base text-ink outline-none placeholder:text-ink-3"
            type="text"
            placeholder="Search archived plans — slug, summary, date…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label="Search archived plans"
          />
          {query && (
            <span
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-sans text-sm text-ink-3 hover:bg-cream-mid hover:text-ink"
              onClick={() => setQuery('')}
            >
              <Icon name="close" size={13} /> clear
            </span>
          )}
          <span className="rounded bg-cream px-1.5 py-0.5 font-mono text-xs text-ink-3 ring-1 ring-border">
            ⌘K
          </span>
        </div>

        <div className="flex gap-7 border-l border-border pl-7">
          {(
            [
              [stats.totalPlans, 'archived plans'],
              [stats.totalTasks, 'tasks completed'],
              [stats.totalPhases, 'phases run'],
            ] as const
          ).map(([value, label]) => (
            <div key={label} className="text-right font-sans">
              <div className="font-display text-4xl font-bold leading-none text-ink">{value}</div>
              <div className="mt-1 font-mono text-xs uppercase text-ink-3">{label}</div>
            </div>
          ))}
        </div>
      </div>
      {(query || from || to) && (
        <div className="flex items-center justify-between border-b border-dalia/20 bg-dalia-bg px-7 py-2.5 font-sans text-base text-dalia-deep">
          <span>
            <strong className="text-ink">{rows.length}</strong>{' '}
            {rows.length === 1 ? 'result' : 'results'}
            {query && (
              <>
                {' '}
                for <Chip>{query}</Chip>
              </>
            )}
          </span>
          <span className="font-mono text-xs opacity-70">
            searching across slug · summary · created date
          </span>
        </div>
      )}
      <ArchiveMonthGroups rows={rows} total={plans.length} query={query} />
      <div className="flex items-center justify-between border-t border-border bg-cream-mid px-7 py-2 font-mono text-xs text-ink-3">
        <span>
          workspace · <strong>{ARCHIVE_PATH}</strong>
        </span>
      </div>
    </>
  );
}

function EmptyState({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-7 py-12 text-center">
      <div className="font-display text-2xl font-semibold text-ink">{title}</div>
      <div className="text-base text-ink-3">{children}</div>
    </div>
  );
}

const toArchiveView = (api: PlanSummary): ArchivePlanView => {
  const slug = stripIdPrefix(api.name);
  return {
    id: api.id,
    name: api.name,
    slug,
    title: humanizeSlug(slug),
    summary: api.summary ?? '',
    done: api.done ?? 0,
    total: api.total ?? 0,
    phaseCount: api.phaseCount ?? 0,
    created: api.created ?? '',
    archived: api.archived,
  };
};

export function ArchiveRoute() {
  return (
    <ResourceGate resource={usePlans()} loadingLabel="Loading archive…" header={<ArchiveChrome />}>
      {plans => (
        <ArchiveScreen
          plans={plans
            .filter(p => p.archived)
            .map(toArchiveView)
            .sort(byCreatedDesc)}
        />
      )}
    </ResourceGate>
  );
}
