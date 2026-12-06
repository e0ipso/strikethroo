// Archived plans carry no completion date, so `created` is the only date axis.

import { Fragment, type ReactNode } from 'react';

export interface ArchivePlanView {
  id: number;
  name: string;
  slug: string;
  title: string;
  summary: string;
  done: number;
  total: number;
  phaseCount: number;
  created: string;
  archived: boolean;
}

const escapeRegExp = (query: string): string => query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function filterPlans<T extends ArchivePlanView>(plans: T[], query: string): T[] {
  if (!query) return plans;
  const re = new RegExp(escapeRegExp(query), 'i');
  return plans.filter(
    p => re.test(p.title) || re.test(p.slug) || re.test(p.summary) || re.test(p.created)
  );
}

/** React nodes, never raw HTML. */
export function highlight(text: string | null | undefined, query: string): ReactNode {
  if (text == null) return null;
  if (!query) return text;
  const escaped = escapeRegExp(query);
  const parts = text.split(new RegExp(`(${escaped})`, 'ig'));
  const matcher = new RegExp(`^${escaped}$`, 'i');
  return parts.map((part, i) =>
    matcher.test(part) ? (
      <mark key={i} className="rounded-sm bg-amber-200/70 px-0.5 text-inherit">
        {part}
      </mark>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  );
}

export interface ArchiveStats {
  totalPlans: number;
  totalTasks: number;
  totalPhases: number;
}

export function archiveStats(plans: ArchivePlanView[]): ArchiveStats {
  return plans.reduce<ArchiveStats>(
    (acc, p) => ({
      totalPlans: acc.totalPlans + 1,
      totalTasks: acc.totalTasks + p.total,
      totalPhases: acc.totalPhases + p.phaseCount,
    }),
    { totalPlans: 0, totalTasks: 0, totalPhases: 0 }
  );
}

/** ISO `YYYY-MM-DD` dates order correctly as strings. */
export function byCreatedDesc(a: ArchivePlanView, b: ArchivePlanView): number {
  if (a.created === b.created) return 0;
  return a.created < b.created ? 1 : -1;
}

/** Inclusive; an empty bound is open. An undated plan is excluded once either bound is set. */
export function filterByDateRange<T extends ArchivePlanView>(
  plans: T[],
  from?: string,
  to?: string
): T[] {
  if (!from && !to) return plans;
  return plans.filter(
    p => p.created !== '' && !(from && p.created < from) && !(to && p.created > to)
  );
}

export interface MonthGroup {
  month: string;
  label: string;
  plans: ArchivePlanView[];
}

const MONTH_NAMES =
  'January February March April May June July August September October November December'.split(
    ' '
  );

const UNKNOWN_MONTH = 'unknown';
const UNKNOWN_LABEL = 'No date';

function monthLabel(key: string): string {
  if (key === UNKNOWN_MONTH) return UNKNOWN_LABEL;
  const [year, month] = key.split('-');
  const name = MONTH_NAMES[Number(month) - 1];
  return name ? `${name} ${year}` : key;
}

/** Newest month first; undated plans last. */
export function groupByMonth(plans: ArchivePlanView[]): MonthGroup[] {
  const buckets = new Map<string, ArchivePlanView[]>();
  for (const p of plans) {
    const raw = p.created;
    const key = raw && raw.length >= 7 ? raw.slice(0, 7) : UNKNOWN_MONTH;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(p);
    else buckets.set(key, [p]);
  }
  return [...buckets.keys()]
    .sort((a, b) => {
      if (a === UNKNOWN_MONTH) return 1;
      if (b === UNKNOWN_MONTH) return -1;
      return a < b ? 1 : a > b ? -1 : 0;
    })
    .map(month => ({ month, label: monthLabel(month), plans: buckets.get(month)! }));
}
