import { Toggle } from '@base-ui-components/react/toggle';
import { Icon, type IconName } from './primitives';
import { cn } from '../vendor/utils/cn';
import { ThemeToggle } from '../theme/ThemeToggle';
import { useCapabilities } from '../data/api';
import { useNavigate, useRoute, type RouteSection } from '../router';

type NavLabel = 'Plans' | 'Archive' | 'Customize';

const NAV_ITEMS: { label: NavLabel; icon: IconName; path: string }[] = [
  { label: 'Plans', icon: 'plans', path: '/' },
  { label: 'Archive', icon: 'archive', path: '/archive' },
  { label: 'Customize', icon: 'settings', path: '/customize' },
];

/** A `Record` so a new route section without a nav entry fails to compile. */
const ACTIVE_LABEL: Record<RouteSection, NavLabel> = {
  plans: 'Plans',
  planDetail: 'Plans',
  taskDetail: 'Plans',
  archive: 'Archive',
  customize: 'Customize',
  customizeDetail: 'Customize',
};

export function Sidebar({
  counts = {},
  collapsed = false,
  onCollapsedChange,
}: {
  counts?: Partial<Record<NavLabel, number>>;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  const route = useRoute();
  const navigate = useNavigate();
  const active = ACTIVE_LABEL[route.section];
  // The footer shows the hosting project, or the workspace path until it loads.
  const caps = useCapabilities();
  const project = caps.status === 'data' ? caps.data.project : undefined;

  const collapseToggle = (
    <Toggle
      className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-3 hover:bg-black/5 hover:text-ink dark:hover:bg-white/10"
      pressed={collapsed}
      onPressedChange={next => onCollapsedChange?.(next)}
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
    >
      <Icon
        name="chevron"
        size={16}
        style={{ transform: collapsed ? 'rotate(-90deg)' : 'rotate(90deg)' }}
      />
    </Toggle>
  );

  return (
    // Sticky, viewport-high, and `self-start` so the footer stays visible.
    <aside
      className={cn(
        'sticky top-0 flex h-screen shrink-0 flex-col self-start overflow-y-auto border-r border-border bg-cream-mid pt-5 pb-4',
        collapsed ? 'w-16 items-center px-2.5' : 'w-64 px-3.5'
      )}
    >
      <div
        className={cn(
          'flex items-baseline gap-2 pb-5 font-sans text-2xl font-normal text-ink',
          collapsed ? 'justify-center' : 'px-1.5'
        )}
      >
        {collapsed ? (
          // The favicon itself, so the collapsed rail matches the browser tab.
          <span
            className="inline-block text-ink [&_img]:block [&_svg]:block"
            style={{ width: 28, height: 28 }}
            role="img"
            aria-label="strikethroo"
          >
            <img src="/favicon.svg" width={28} height={28} alt="" />
          </span>
        ) : (
          <>
            {/* The strike crosses the x-height midline (0.631em), not the em-box center; keep
                these em values instead of top-1/2 or h-px. */}
            <span className="relative inline-block font-sans font-normal leading-none tracking-[-0.015em] after:pointer-events-none after:absolute after:inset-x-0 after:top-[0.631em] after:h-[0.058em] after:-translate-y-1/2 after:bg-current after:content-['']">
              strikethroo
            </span>
            <span className="ml-1 font-mono text-xs font-medium uppercase text-ink-3">
              v{__APP_VERSION__}
            </span>
          </>
        )}
      </div>
      {!collapsed && (
        <div className="px-2.5 pt-3 pb-1.5 font-sans text-xs font-semibold uppercase tracking-wide text-ink-3">
          Workspace
        </div>
      )}
      <nav className={cn('flex flex-col gap-px', collapsed && 'items-center')}>
        {NAV_ITEMS.map(it => {
          const count = counts[it.label];
          const isActive = it.label === active;
          return (
            <div
              key={it.label}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'relative flex cursor-pointer items-center rounded-md text-base font-medium hover:bg-black/5 hover:text-ink dark:hover:bg-white/10',
                collapsed ? 'w-9 justify-center p-2' : 'gap-2.5 px-2.5 py-2',
                isActive
                  ? cn(
                      "bg-cream text-ink shadow-sm ring-1 ring-border-soft before:absolute before:top-2 before:bottom-2 before:w-0.5 before:rounded-sm before:bg-dalia before:content-['']",
                      collapsed ? 'before:-left-2.5' : 'before:-left-3.5'
                    )
                  : 'text-ink-2'
              )}
              onClick={() => navigate(it.path)}
              title={collapsed ? it.label : undefined}
            >
              <Icon name={it.icon} size={15} />
              {!collapsed && <span>{it.label}</span>}
              {!collapsed && count != null && (
                <span className="ml-auto font-mono text-xs text-ink-3">{count}</span>
              )}
            </div>
          );
        })}
      </nav>
      <div
        className={cn(
          'mt-auto font-mono text-xs leading-normal text-ink-3',
          collapsed ? 'flex justify-center' : 'border-t border-border-soft px-2.5 pt-3'
        )}
      >
        {collapsed ? (
          collapseToggle
        ) : (
          <>
            <strong
              data-testid="project-name"
              className="mb-2.5 block cursor-default overflow-hidden text-ellipsis whitespace-nowrap font-semibold text-ink-2"
              title={project?.path ?? undefined}
            >
              {project?.name ?? '.ai/strikethroo/'}
            </strong>
            <div className="flex items-center justify-between gap-2">
              <ThemeToggle />
              {collapseToggle}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
