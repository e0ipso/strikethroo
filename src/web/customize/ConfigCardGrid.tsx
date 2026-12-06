import type { ConfigFile } from '../data/api';
import { cn } from '../vendor/utils/cn';
import { useNavigate } from '../router';

export type ConfigKind = 'hooks' | 'templates';

function ConfigCard({ file, kind }: { file: ConfigFile; kind: ConfigKind }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      data-testid="config-card"
      className={cn(
        'flex flex-col gap-2 text-left',
        'rounded-card border border-border-soft bg-cream px-5 py-4',
        'cursor-pointer shadow-sm transition-colors',
        'hover:border-ink-4 hover:bg-cream-mid hover:shadow',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dalia'
      )}
      // A file id can carry a space, `#`, `%`, or `+`; `parsePath` decodes it once.
      onClick={() =>
        navigate(`/customize/${encodeURIComponent(kind)}/${encodeURIComponent(file.id)}`)
      }
    >
      <span data-testid="config-card-eyebrow" className="break-all font-mono text-xs text-ink-3">
        .ai/strikethroo/{file.relPath}
      </span>
      <span data-testid="config-card-title" className="font-display text-2xl font-bold text-ink">
        {file.id}
      </span>
      {file.description && (
        <p data-testid="config-card-desc" className="m-0 text-base text-ink-2">
          {file.description}
        </p>
      )}
    </button>
  );
}

export function ConfigCardGrid({ files, kind }: { files: ConfigFile[]; kind: ConfigKind }) {
  return (
    <div
      data-testid="config-grid"
      className="grid flex-1 content-start grid-cols-1 gap-4 overflow-auto px-8 py-6 sm:grid-cols-2 lg:grid-cols-3"
    >
      {files.map(file => (
        <ConfigCard key={file.id} file={file} kind={kind} />
      ))}
    </div>
  );
}
