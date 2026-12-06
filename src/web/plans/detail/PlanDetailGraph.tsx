// Prefers the Architectural Approach diagram; a plan without one shows an empty state.

import { useState, type ReactNode } from 'react';
import type { PlanDetail } from '../../data/api';
import { Chip, LABEL } from '../../components/primitives';
import { cn } from '../../vendor/utils/cn';
import { MermaidSvg } from './MermaidError';
import { basename } from './ReaderProse';

const GRAPH_CONTAINER = 'flex min-h-0 flex-1 flex-col overflow-hidden bg-cream px-7 pb-3.5 pt-5';

const GRAPH_CANVAS =
  'flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-card border border-border-soft bg-cream px-6 py-5';

function GraphStrip({
  filename,
  architectural,
  children,
}: {
  filename: string;
  architectural?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border-soft bg-cream px-7 py-3.5">
      <div className="flex items-center gap-2.5">
        <span className={LABEL}>Embedded in</span>
        <Chip>{filename}</Chip>
        {architectural && (
          <span className="text-sm italic text-ink-3">## Architectural Approach</span>
        )}
      </div>
      {children}
    </div>
  );
}

function GraphLegend() {
  return (
    <div
      data-testid="graph-legend"
      className="mt-3 flex items-center gap-4 border-t border-border-soft pt-2.5 font-sans text-sm text-ink-3"
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3.5 w-3.5 rounded-sm border border-dashed border-ink-3 bg-cream-mid dark:bg-transparent" />
        input from source doc
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3.5 w-3.5 rounded-sm bg-done-bg ring-1 ring-inset ring-done" />
        generated task
      </span>
      <span className="flex-1" />
      <span className="text-xs text-ink-3">node kinds as authored in the plan diagram</span>
    </div>
  );
}

export function PlanDetailGraph({ detail }: { detail: PlanDetail }) {
  const diagram = detail.mermaid.find(b => b.isArchitecturalApproach) ?? detail.mermaid[0];
  const [view, setView] = useState<'rendered' | 'source'>('rendered');
  const source = diagram?.source.trim() ?? '';

  return (
    <>
      <GraphStrip filename={basename(detail.file)} architectural={diagram?.isArchitecturalApproach}>
        {diagram && (
          <div
            data-testid="graph-toggle"
            className="inline-flex rounded-md bg-cream-mid p-0.5 ring-1 ring-inset ring-border-soft dark:bg-black/25"
          >
            {(['rendered', 'source'] as const).map(option => (
              <div
                key={option}
                className={cn(
                  'rounded px-3 py-1 text-sm font-medium text-ink-3',
                  view === option &&
                    'bg-cream font-semibold text-ink shadow-sm ring-1 ring-border-soft dark:bg-cream-mid'
                )}
                onClick={() => setView(option)}
              >
                {option === 'rendered' ? 'Rendered' : 'Source'}
              </div>
            ))}
          </div>
        )}
      </GraphStrip>

      <div className={GRAPH_CONTAINER} data-testid="graph">
        {!diagram || view === 'rendered' ? (
          <div className={GRAPH_CANVAS} data-testid="graph-canvas">
            {diagram ? (
              <MermaidSvg
                source={source}
                loadingClassName="p-7 font-sans text-sm text-ink-3"
                hostClassName="mermaid-host flex h-full w-full items-center justify-center [&_svg]:h-auto [&_svg]:max-h-full [&_svg]:max-w-full"
              />
            ) : (
              <div className="p-7 font-sans text-sm text-ink-3">
                no diagram · this plan embeds no mermaid block
              </div>
            )}
          </div>
        ) : (
          <pre
            data-testid="graph-source"
            className="m-0 flex-1 overflow-auto whitespace-pre rounded-card bg-deep px-5 py-5 font-mono text-sm leading-relaxed text-cream"
          >
            {source}
          </pre>
        )}
        {diagram && <GraphLegend />}
      </div>
    </>
  );
}
