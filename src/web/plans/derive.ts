import type { PlanSummary, PlanState, MarkdownSection } from '../data/api';

const KNOWN_STATES: readonly PlanState[] = ['drafted', 'ready', 'doing', 'done'];

/** Counts are `null` without tasks, so views say "no tasks generated yet" instead of `0/0`. */
export interface PlanView {
  id: number;
  /** The composite directory name (`{id}--{slug}`), the plan's URL-safe key. */
  name: string;
  /** `name` without the `NN--` prefix. */
  slug: string;
  /** Derived from the slug; the API carries no title. */
  title: string;
  summary: string;
  state: PlanState;
  done: number | null;
  total: number | null;
  phases: number | null;
  created: string;
}

export const stripIdPrefix = (name: string): string => name.replace(/^\d+--/, '');

/** `some_plan-name` → `Some Plan Name`. */
export const humanizeSlug = (slug: string): string =>
  slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** An unknown state maps to `drafted`. */
export const mapPlan = (api: PlanSummary): PlanView => {
  const slug = stripIdPrefix(api.name);
  const hasTasks = typeof api.total === 'number' && api.total > 0;
  return {
    id: api.id,
    name: api.name,
    slug,
    title: humanizeSlug(slug),
    summary: api.summary ?? '',
    state: (KNOWN_STATES as readonly string[]).includes(api.state) ? api.state : 'drafted',
    done: hasTasks ? api.done : null,
    total: hasTasks ? api.total : null,
    phases: typeof api.phaseCount === 'number' && api.phaseCount > 0 ? api.phaseCount : null,
    created: api.created ?? '',
  };
};

export const tabCounts = (plans: PlanView[]) => ({
  all: plans.length,
  active: plans.filter(p => p.state === 'doing' || p.state === 'ready').length,
  drafts: plans.filter(p => p.state === 'drafted').length,
});

export const progressPct = (done: number | null, total: number | null): number => {
  if (total == null || total === 0 || done == null) return 0;
  return (done / total) * 100;
};

export const groupByState = (plans: PlanView[]): Record<PlanState, PlanView[]> => {
  const groups: Record<PlanState, PlanView[]> = { drafted: [], ready: [], doing: [], done: [] };
  for (const plan of plans) groups[plan.state].push(plan);
  return groups;
};

/** The plan markdown path, or the `NN--slug` placeholder when `name` is empty. */
export const planMdPath = (plan: Pick<PlanView, 'name'>): string => {
  const dir = plan.name || 'NN--slug';
  return `.ai/strikethroo/plans/${dir}/plan-${dir}.md`;
};

const splitAt = (
  sections: MarkdownSection[],
  boundary: RegExp
): [MarkdownSection[], MarkdownSection[]] => {
  const idx = sections.findIndex(s => boundary.test(s.heading));
  return idx === -1 ? [sections, []] : [sections.slice(0, idx), sections.slice(idx)];
};

/** Older plans order "Notes" and "Execution Blueprint" either way, so split at the first. */
export const splitResultsSections = (
  sections: MarkdownSection[]
): { planSections: MarkdownSection[]; resultsSections: MarkdownSection[] } => {
  const [planSections, resultsSections] = splitAt(sections, /^(notes|execution\s+blueprint)\b/i);
  return { planSections, resultsSections };
};

const OVERVIEW_HEADING_RE = /^(plan\s+clarifications|executive\s+summary|success\s+criteria)$/i;

/** Original Work Order stays in Design. */
export const splitOverviewSections = (sections: MarkdownSection[]) => {
  const isOverview = (s: MarkdownSection) => OVERVIEW_HEADING_RE.test(s.heading.trim());
  return {
    overviewSections: sections.filter(isOverview),
    designSections: sections.filter(s => !isOverview(s)),
  };
};

export const splitTaskSections = (
  sections: MarkdownSection[]
): { bodySections: MarkdownSection[]; notesSections: MarkdownSection[] } => {
  const [bodySections, notesSections] = splitAt(sections, /^implementation\s+notes\b/i);
  return { bodySections, notesSections };
};

/** The notes tab is already a disclosure, so one root `<details>` is unwrapped. */
export const unwrapRootDetails = (content: string): string => {
  const match = content.trim().match(/^<details\b[^>]*>([\s\S]*)<\/details>\s*$/i);
  if (!match) return content;
  return match[1].replace(/^\s*<summary\b[^>]*>[\s\S]*?<\/summary>/i, '').trim();
};

export const progressDots = (
  done: number | null,
  total: number | null,
  state: PlanState
): ('done' | 'doing' | 'pending')[] => {
  if (total == null) return [];
  const completed = done ?? 0;
  return Array.from({ length: total }, (_, i) =>
    i < completed ? 'done' : state === 'doing' && i === completed ? 'doing' : 'pending'
  );
};
