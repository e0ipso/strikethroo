// An unreachable API is a visible state, never a blank.

import type { ReactNode } from 'react';
import type { Resource } from '../data/api';
import { StatusPill } from './primitives';

const SURFACE = 'flex items-center gap-3 p-7 font-sans text-sm text-ink-3';

export function LoadingSurface({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className={SURFACE} role="status" aria-live="polite">
      <StatusPill kind="doing" label="loading" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorSurface({ error }: { error: Error }) {
  return (
    <div className={SURFACE} role="alert">
      <StatusPill kind="todo" label="unavailable" />
      <span>
        Could not reach the workspace API. Is the server running?
        <br />
        <span className="font-mono text-xs text-ink-4">{error.message}</span>
      </span>
    </div>
  );
}

export function NotFoundSurface({ children }: { children: ReactNode }) {
  return (
    <div className={SURFACE} role="alert">
      <StatusPill kind="todo" label="not found" />
      <span>{children}</span>
    </div>
  );
}

/** `header` shows only above the loading or error surface; `children` gets a re-read error. */
export function ResourceGate<T>({
  resource,
  loadingLabel,
  header,
  children,
}: {
  resource: Resource<T>;
  loadingLabel: string;
  header?: ReactNode;
  children: (data: T, readError?: Error) => ReactNode;
}) {
  if (resource.status === 'data') return <>{children(resource.data, resource.error)}</>;
  return (
    <>
      {header}
      {resource.status === 'loading' ? (
        <LoadingSurface label={loadingLabel} />
      ) : (
        <ErrorSurface error={resource.error} />
      )}
    </>
  );
}
