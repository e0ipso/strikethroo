// Shared prose for plan tabs and Task Detail; HTML comes only from `renderMarkdown`, the SPA's
// sanitization boundary. Success Criteria render as marker rows, never checkboxes (see Tickbox).

import type { ReactNode } from 'react';
import type { MarkdownSection, PlanDetail } from '../../data/api';
import { renderMarkdown } from '../../render/markdown';
import { cn } from '../../vendor/utils/cn';
import { BlueprintRail } from './BlueprintRail';
import { MermaidSvg } from './MermaidError';

export const basename = (filePath: string): string => filePath.split(/[\\/]/).pop() ?? filePath;

// `renderMarkdown` emits `li.md-task` inside the innerHTML subtree, where the class scanner
// cannot see it, so its rules live here.
const PROSE_CONTAINER = cn(
  'prose dark:prose-invert max-w-none',
  'prose-headings:font-display prose-a:text-dalia-dark prose-a:font-medium prose-code:font-mono',
  "[&_li.md-task]:list-none [&_li.md-task]:ml-[-1.25rem] [&_li.md-task]:before:content-['–'] [&_li.md-task]:before:mr-2 [&_li.md-task]:before:text-ink-3",
  '[&_li.md-task--done]:line-through [&_li.md-task--done]:text-ink-3'
);

export const READER_META =
  'mb-6 flex flex-wrap items-baseline gap-x-3.5 gap-y-1 font-mono text-sm text-ink-3 [&>*]:whitespace-nowrap';

export function ReaderColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex-1 overflow-hidden px-6 py-7 lg:px-10" data-testid="reader">
      <div className="mx-auto max-w-6xl">{children}</div>
    </div>
  );
}

const SUCCESS_CRITERIA_RE = /success\s+criteria/i;
const MERMAID_FENCE_RE = /```mermaid[ \t]*\r?\n([\s\S]*?)\r?\n```/g;

/** Top-level `- `, `* `, or `1. ` items; nested items flatten to their text. */
function extractCriteria(content: string): string[] {
  const criteria: string[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const m = raw.trim().match(/^(?:[-*]|\d+\.)\s+(.*)$/);
    if (m && m[1]) criteria.push(m[1].trim());
  }
  return criteria;
}

type Segment = { kind: 'md'; text: string } | { kind: 'mermaid'; src: string };

function segmentMermaid(content: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  for (const match of content.matchAll(MERMAID_FENCE_RE)) {
    const before = content.slice(lastIndex, match.index);
    if (before.trim().length > 0) segments.push({ kind: 'md', text: before });
    segments.push({ kind: 'mermaid', src: (match[1] ?? '').trim() });
    lastIndex = match.index + match[0].length;
  }
  const tail = content.slice(lastIndex);
  if (tail.trim().length > 0) segments.push({ kind: 'md', text: tail });
  return segments;
}

function MermaidDiagram({ src }: { src: string }) {
  return (
    <div
      data-testid="reader-mermaid"
      className="my-3.5 overflow-hidden rounded-card border border-border bg-cream-mid"
    >
      <div className="flex items-center justify-between gap-2.5 border-b border-border-soft px-3 py-2 font-mono text-xs uppercase tracking-wide text-ink-3">
        <span>mermaid</span>
        <span className="normal-case tracking-normal italic">Graph tab</span>
      </div>
      <MermaidSvg
        source={src}
        loadingClassName="px-3.5 py-4 font-sans text-sm text-ink-3"
        hostClassName="mermaid-host flex h-auto w-full items-center justify-center px-3.5 py-4 [&_svg]:h-auto [&_svg]:max-h-full [&_svg]:max-w-full"
      />
      <details className="border-t border-border-soft">
        <summary className="cursor-pointer px-3 py-2 font-mono text-xs uppercase tracking-wide text-ink-3">
          source
        </summary>
        <pre
          data-testid="reader-mermaid-src"
          className="m-0 overflow-x-auto whitespace-pre px-3.5 py-3 font-mono text-sm leading-normal text-ink-2"
        >
          {src}
        </pre>
      </details>
    </div>
  );
}

/** An empty heading renders the body alone. */
export function Section({ section }: { section: MarkdownSection }) {
  const heading = section.heading.trim() ? (
    <h3
      data-testid="reader-heading"
      className="mb-3 mt-8 font-display text-3xl font-bold leading-tight text-ink"
    >
      <span data-testid="reader-hash" className="mr-1.5 font-mono text-xl font-medium text-dalia">
        ##
      </span>
      {section.heading}
    </h3>
  ) : null;

  const criteria = SUCCESS_CRITERIA_RE.test(section.heading)
    ? extractCriteria(section.content)
    : [];
  if (criteria.length > 0) {
    return (
      <>
        {heading}
        <div className="mt-2 flex flex-col gap-1">
          {criteria.map((text, i) => (
            <div
              key={i}
              data-testid="crit-row"
              className="flex items-center gap-2 py-1 text-base text-ink-3"
            >
              <span className="w-4 shrink-0 text-center leading-snug text-ink-3" aria-hidden="true">
                –
              </span>
              <span className="leading-snug">{text}</span>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      {heading}
      {segmentMermaid(section.content).map((seg, i) =>
        seg.kind === 'mermaid' ? (
          <MermaidDiagram key={i} src={seg.src} />
        ) : (
          <div
            key={i}
            className={PROSE_CONTAINER}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(seg.text) }}
          />
        )
      )}
    </>
  );
}

export function PlanDetailReader({
  detail,
  sections,
  showBlueprintRail = true,
}: {
  detail: PlanDetail;
  sections: MarkdownSection[];
  showBlueprintRail?: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="min-w-0 flex-1">
        <ReaderColumn>
          <div className={READER_META} data-testid="reader-meta">
            <span className="font-mono text-sm text-ink-2">{basename(detail.file)}</span>
            <span>·</span>
            <span>
              id · <strong className="text-ink-2">{detail.id}</strong>
            </span>
            {detail.created && (
              <>
                <span>·</span>
                <span>created · {detail.created}</span>
              </>
            )}
            <span>·</span>
            <span>
              {detail.phaseCount} phases · {detail.tasks.length} tasks
            </span>
          </div>
          {sections.map((section, i) => (
            <Section key={i} section={section} />
          ))}
        </ReaderColumn>
      </div>
      {showBlueprintRail && (
        <div className="lg:w-96 lg:shrink-0">
          <BlueprintRail planId={detail.name} phases={detail.phases} tasks={detail.tasks} />
        </div>
      )}
    </div>
  );
}

export function PlanDetailResults({ resultsSections }: { resultsSections: MarkdownSection[] }) {
  return (
    <ReaderColumn>
      {resultsSections.length === 0 ? (
        <p className={READER_META}>This plan has no Notes or Execution Blueprint section.</p>
      ) : (
        resultsSections.map((section, i) => <Section key={i} section={section} />)
      )}
    </ReaderColumn>
  );
}
