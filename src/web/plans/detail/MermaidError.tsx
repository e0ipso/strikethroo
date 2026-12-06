// Shared by the Graph tab and inline Reader diagrams. The parser error renders as inert `<pre>`;
// mermaid's own error graphic is suppressed in render/mermaid.ts.

import { useEffect, useState } from 'react';
import { Frown } from 'lucide-react';
import { errorMessage } from '../../data/api';
import { renderMermaid } from '../../render/mermaid';
import { useTheme } from '../../theme/ThemeProvider';

function MermaidError({ message }: { message: string }) {
  return (
    <div
      data-testid="mermaid-error"
      className="flex flex-col items-center gap-2 p-7 text-center font-sans text-sm text-ink-3"
    >
      <Frown className="text-danger opacity-90" size={30} strokeWidth={1.6} aria-hidden="true" />
      <div className="font-semibold text-ink-2">Couldn&rsquo;t draw this diagram</div>
      <details className="mt-1 w-full max-w-xl">
        <summary className="cursor-pointer font-mono text-xs uppercase tracking-wide text-ink-3 hover:text-ink-2">
          Details
        </summary>
        <pre className="mt-2 whitespace-pre-wrap break-words rounded-md border border-border-soft bg-cream-mid px-3 py-2 text-left font-mono text-xs leading-normal text-ink-2">
          {message}
        </pre>
      </details>
    </div>
  );
}

function useMermaidSvg(source: string): { svg: string | null; error: string | null } {
  const { resolved } = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSvg(null);
    setError(null);
    renderMermaid(source, resolved)
      .then(out => {
        if (!cancelled) setSvg(out);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [source, resolved]);

  return { svg, error };
}

/** `source` rendered for the active theme, or its loading line or error. */
export function MermaidSvg({
  source,
  hostClassName,
  loadingClassName,
}: {
  source: string;
  hostClassName: string;
  loadingClassName: string;
}) {
  const { svg, error } = useMermaidSvg(source);
  if (error) return <MermaidError message={error} />;
  if (svg == null) return <div className={loadingClassName}>rendering mermaid…</div>;
  return <div className={hostClassName} dangerouslySetInnerHTML={{ __html: svg }} />;
}
