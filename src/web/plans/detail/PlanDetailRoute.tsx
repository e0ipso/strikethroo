import { useState, type ReactNode } from 'react';
import { Chrome, type ChromeTab } from '../../components/Chrome';
import { StatusPill, Button, type StatusKind } from '../../components/primitives';
import { ResourceGate } from '../../components/StateSurface';
import {
  usePlanDetail,
  useCapabilities,
  isReadOnly,
  launchSelfReview,
  type PlanDetail,
} from '../../data/api';
import {
  humanizeSlug,
  stripIdPrefix,
  splitResultsSections,
  splitOverviewSections,
} from '../derive';
import { copyToClipboard } from '../../vendor/utils/clipboard';
import { useModal, PlanModals } from '../modals';
import { PlanDetailReader, PlanDetailResults } from './ReaderProse';
import { PlanDetailGraph } from './PlanDetailGraph';
import { ExecSwimlanesView } from '../exec/ExecSwimlanesView';

type DetailTab = 'plan' | 'design' | 'results' | 'graph' | 'tasks';

function LoadedRoute({ detail }: { detail: PlanDetail }) {
  const [activeTab, setActiveTab] = useState<DetailTab>('plan');
  const modal = useModal();
  const caps = useCapabilities();
  const readOnly = isReadOnly(caps);
  const [launching, setLaunching] = useState(false);

  const slug = stripIdPrefix(detail.name);
  const title = humanizeSlug(slug);

  // As the server resolved it: rebuilding the path breaks for an archived or renamed plan.
  const planPath = detail.file;

  // Without self-review, or when a launch fails, the modal shows the promo or the fallback.
  const onReview = () => {
    const available = caps.status === 'data' && caps.data.selfReview;
    if (!available) {
      modal.openReview(planPath);
      return;
    }
    setLaunching(true);
    void launchSelfReview(planPath).then(result => {
      setLaunching(false);
      if (!result.ok) modal.openReview(planPath);
    });
  };

  const { planSections, resultsSections } = splitResultsSections(detail.sections);
  const { overviewSections, designSections } = splitOverviewSections(planSections);
  const hasOverview = overviewSections.length > 0;
  const tabIds: DetailTab[] = hasOverview
    ? ['plan', 'design', 'results', 'graph', 'tasks']
    : ['plan', 'results', 'graph', 'tasks'];
  const tabs: ChromeTab[] = [
    ...(hasOverview ? ['Overview', 'Design'] : ['Plan']),
    'Results',
    'Graph',
    ['Tasks', detail.tasks.length],
  ];
  // Preserve the selected tab when live updates change the narrative tab set.
  const selectedTab = tabIds.includes(activeTab) ? activeTab : 'plan';

  const bodies: Record<DetailTab, ReactNode> = {
    plan: (
      <PlanDetailReader
        detail={detail}
        sections={hasOverview ? overviewSections : planSections}
        showBlueprintRail={!hasOverview}
      />
    ),
    design: <PlanDetailReader detail={detail} sections={designSections} />,
    results: <PlanDetailResults resultsSections={resultsSections} />,
    graph: <PlanDetailGraph detail={detail} />,
    tasks: <ExecSwimlanesView detail={detail} />,
  };

  return (
    <>
      <Chrome
        title={title}
        crumbs={[{ label: 'Plans', href: '/' }, slug, 'plan.md']}
        tabs={tabs}
        activeTab={tabIds.indexOf(selectedTab)}
        onTabSelect={index => setActiveTab(tabIds[index])}
        right={
          <>
            <StatusPill kind={detail.state as StatusKind} />
            {detail.state === 'drafted' && !readOnly && (
              <Button
                kind="outline"
                size="sm"
                icon="review"
                onClick={launching ? undefined : onReview}
              >
                {launching ? 'Launching…' : 'Review in self-review'}
              </Button>
            )}
            <Button kind="ghost" size="sm" icon="copy" onClick={() => copyToClipboard(detail.file)}>
              Copy path
            </Button>
          </>
        }
      />
      {bodies[selectedTab]}
      <PlanModals modal={modal.modal} onClose={modal.close} />
    </>
  );
}

export function PlanDetailRoute({ id }: { id: string }) {
  return (
    <ResourceGate resource={usePlanDetail(id)} loadingLabel={`Loading plan ${id}…`}>
      {detail => <LoadedRoute detail={detail} />}
    </ResourceGate>
  );
}
