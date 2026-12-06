import { useCallback, useState } from 'react';
import { RouterProvider, useRoute, type Route } from './router';
import { LiveUpdatesProvider } from './data/live';
import { ThemeProvider } from './theme/ThemeProvider';
import { Sidebar } from './components/Sidebar';
import { persistCollapsed, readStoredCollapsed } from './components/railCollapse';
import { PlansProvider, usePlans } from './data/api';
import { PlansRoute } from './plans/PlansRoute';
import { PlanDetailRoute } from './plans/detail/PlanDetailRoute';
import { TaskDetailRoute } from './plans/detail/TaskDetailRoute';
import { ArchiveRoute } from './archive/ArchiveRoute';
import { CustomizeRoute } from './customize/CustomizeRoute';
import { CustomizeDetailRoute } from './customize/CustomizeDetailRoute';

function RouteContent({ route }: { route: Route }) {
  const { id = '', taskId = '', kind = '' } = route.params;
  switch (route.section) {
    case 'plans':
      return <PlansRoute />;
    case 'planDetail':
      return <PlanDetailRoute id={id} />;
    case 'taskDetail':
      return <TaskDetailRoute id={id} taskId={taskId} />;
    case 'archive':
      return <ArchiveRoute />;
    case 'customize':
      return <CustomizeRoute />;
    case 'customizeDetail':
      return <CustomizeDetailRoute kind={kind} id={id} />;
  }
}

function Shell() {
  const route = useRoute();
  const plans = usePlans();
  const [railCollapsed, setRailCollapsed] = useState(readStoredCollapsed);
  const onCollapsedChange = useCallback((next: boolean) => {
    setRailCollapsed(next);
    persistCollapsed(next);
  }, []);
  const counts =
    plans.status === 'data' ? { Archive: plans.data.filter(p => p.archived).length } : undefined;

  return (
    <div className="relative isolate flex min-h-screen w-full bg-cream font-sans text-base text-ink">
      <Sidebar counts={counts} collapsed={railCollapsed} onCollapsedChange={onCollapsedChange} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <RouteContent route={route} />
      </div>
    </div>
  );
}

// One live stream for the SPA's lifetime; `PlansProvider` sits inside it so the token refreshes
// the shared plan list.
export function App() {
  return (
    <ThemeProvider>
      <LiveUpdatesProvider>
        <PlansProvider>
          <RouterProvider>
            <Shell />
          </RouterProvider>
        </PlansProvider>
      </LiveUpdatesProvider>
    </ThemeProvider>
  );
}
