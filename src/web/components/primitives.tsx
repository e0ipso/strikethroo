// No data fetching, router, or `window` access. Color tokens flip under `.dark`, so only genuine
// shape differences carry `dark:` variants.

import { type CSSProperties, type ReactNode } from 'react';
import { cn } from '../vendor/utils/cn';

const ICON_PATHS = {
  plans: <path d="M3 7h18M3 12h18M3 17h12" />,
  layout: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M9 21V9" />
    </>
  ),
  workflow: (
    <>
      <rect x="3" y="4" width="6" height="6" rx="1" />
      <rect x="15" y="4" width="6" height="6" rx="1" />
      <rect x="9" y="14" width="6" height="6" rx="1" />
      <path d="M6 10v2a2 2 0 0 0 2 2h1M18 10v2a2 2 0 0 1-2 2h-1" />
    </>
  ),
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  archive: (
    <>
      <rect x="2" y="4" width="20" height="5" rx="1" />
      <path d="M4 9v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  filter: <path d="M22 3H2l8 9.5V19l4 2v-8.5L22 3z" />,
  sort: <path d="M3 6h18M6 12h12M10 18h4" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  close: <path d="M18 6L6 18M6 6l12 12" />,
  review: (
    <>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </>
  ),
  branch: (
    <>
      <circle cx="6" cy="3" r="2" />
      <circle cx="6" cy="21" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M6 5v14M18 8a6 6 0 0 1-6 6H6" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  book: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </>
  ),
  columns: (
    <>
      <rect x="3" y="3" width="7" height="18" rx="1" />
      <rect x="14" y="3" width="7" height="18" rx="1" />
    </>
  ),
  folder: (
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v11z" />
  ),
  check: <path d="M20 6L9 17l-5-5" />,
  arrow: <path d="M5 12h14M13 5l7 7-7 7" />,
  parallel: <path d="M4 7h16M4 12h16M4 17h16" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </>
  ),
  moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />,
  monitor: (
    <>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICON_PATHS;

export function Icon({
  name,
  size = 16,
  style,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <span
      className="inline-block align-middle [&>svg]:block"
      style={{ width: size, height: size, ...style }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICON_PATHS[name]}
      </svg>
    </span>
  );
}

export const LABEL = 'font-sans text-base font-semibold uppercase tracking-widest text-dalia-dark';

export type StatusKind = 'todo' | 'doing' | 'done' | 'drafted' | 'ready';

const PILL_BASE =
  'inline-flex items-center gap-1.5 rounded-full py-0.5 pl-2 pr-2.5 font-sans text-xs font-semibold tracking-wide lowercase whitespace-nowrap leading-snug';

const STATUS_PILL_UTILITIES: Record<StatusKind, string> = {
  todo: 'text-ink-3 bg-transparent ring-1 ring-inset ring-border-strong',
  doing: 'text-doing-ink bg-doing-bg',
  done: 'text-done-ink bg-done-bg',
  drafted: 'text-ink-2 bg-transparent ring-1 ring-inset ring-ink-3',
  ready: 'text-dalia-deep bg-dalia-bg',
};

const STATUS_DOT_UTILITIES: Partial<Record<StatusKind, string>> = {
  doing: 'bg-doing',
  done: 'bg-done',
  ready: 'bg-dalia-dark',
};

const STATUS_TEXT: Record<StatusKind, string> = {
  todo: 'todo',
  doing: 'doing',
  done: 'done',
  drafted: 'drafted',
  ready: 'tasks ready',
};

export function StatusPill({ kind, label }: { kind: StatusKind; label?: string }) {
  const utilities = STATUS_PILL_UTILITIES[kind] ?? STATUS_PILL_UTILITIES.todo;
  const text = STATUS_TEXT[kind] ?? STATUS_TEXT.todo;
  return (
    <span data-testid="status-pill" data-kind={kind} className={cn(PILL_BASE, utilities)}>
      {kind !== 'drafted' && kind !== 'todo' && (
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', STATUS_DOT_UTILITIES[kind])} />
      )}
      {label ?? text}
    </span>
  );
}

export type TickboxState = 'todo' | 'doing' | 'done';

const TICKBOX_BASE =
  'inline-flex items-center justify-center h-4 w-4 shrink-0 rounded bg-cream dark:bg-cream-mid text-xs leading-none';

/** Interactive controls only: a box implies the user can change it. */
export function Tickbox({ state = 'todo' }: { state?: TickboxState }) {
  if (state === 'done') {
    return (
      <span data-testid="tickbox" className={cn(TICKBOX_BASE, 'bg-done text-cream dark:text-deep')}>
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 6L9 17l-5-5" />
        </svg>
      </span>
    );
  }
  if (state === 'doing') {
    return (
      <span
        data-testid="tickbox"
        className={cn(TICKBOX_BASE, 'bg-doing-bg ring-1 ring-inset ring-doing')}
      >
        <span className="h-2 w-2 rounded-full bg-doing" />
      </span>
    );
  }
  return (
    <span
      data-testid="tickbox"
      className={cn(TICKBOX_BASE, 'text-transparent ring-1 ring-inset ring-ink-3')}
    />
  );
}

export type ButtonKind = 'primary' | 'dalia' | 'outline' | 'ghost';

const BUTTON_BASE =
  'inline-flex items-center gap-2 rounded-md px-3 py-2 font-sans text-base font-medium whitespace-nowrap cursor-pointer border-0 transition-[transform,box-shadow] duration-150 ease-out';

const BUTTON_KIND_UTILITIES: Record<ButtonKind, string> = {
  primary: 'bg-ink text-cream shadow-sm',
  dalia: 'bg-dalia-dark text-cream shadow-sm',
  outline: 'bg-cream text-ink ring-1 ring-inset ring-border-strong',
  ghost: 'bg-transparent text-ink-2 hover:bg-black/5 hover:text-ink dark:hover:bg-white/5',
};

export function Button({
  children,
  kind = 'outline',
  size,
  icon,
  onClick,
}: {
  children: ReactNode;
  kind?: ButtonKind;
  size?: 'sm';
  icon?: IconName;
  onClick?: () => void;
}) {
  return (
    <button
      data-testid="button"
      className={cn(
        BUTTON_BASE,
        BUTTON_KIND_UTILITIES[kind],
        size === 'sm' && 'px-2.5 py-1.5 text-sm'
      )}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={size === 'sm' ? 13 : 14} style={{ marginLeft: -2 }} />}
      {children}
    </button>
  );
}

const CHIP_BASE =
  'inline-flex items-center rounded px-1.5 py-px font-mono text-sm bg-cream-mid text-ink ring-1 ring-inset ring-border-soft';

export function Chip({ children }: { children: ReactNode }) {
  return (
    <span data-testid="chip" className={CHIP_BASE}>
      {children}
    </span>
  );
}

export function BranchChip({ children }: { children: ReactNode }) {
  return (
    <span data-testid="chip" data-variant="branch" className={CHIP_BASE}>
      <span aria-hidden className="mr-1.5 text-xs text-dalia-dark">
        ⎇
      </span>
      {children}
    </span>
  );
}

/** Rendered in-tree, not through a portal, so the `.dark` class on `<html>` cascades to it. */
export function Modal({
  eyebrow,
  title,
  children,
  onClose,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-8 bg-black/40 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-xl rounded-card bg-cream px-7 pt-7 pb-6 shadow-modal"
        onClick={e => e.stopPropagation()}
      >
        <div
          className="absolute top-3.5 right-3.5 flex h-7 w-7 items-center justify-center rounded-md text-ink-3 cursor-pointer hover:bg-cream-mid hover:text-ink"
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </div>
        {eyebrow != null && (
          <div className="font-sans text-xs font-semibold uppercase tracking-widest text-dalia-dark">
            {eyebrow}
          </div>
        )}
        <h2 className="mt-1 mb-3 font-display text-4xl font-bold leading-tight tracking-tight text-ink [font-variation-settings:'opsz'_36]">
          {title}
        </h2>
        <div className="text-base leading-relaxed text-ink-2 [&_strong]:font-semibold [&_strong]:text-ink">
          {children}
        </div>
        {actions && <div className="mt-6 flex justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}
