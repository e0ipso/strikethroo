import { useState } from 'react';
import { Chrome } from '../components/Chrome';
import { Button } from '../components/primitives';
import { ResourceGate } from '../components/StateSurface';
import { usePlans, useReadOnly } from '../data/api';
import { PlansCardView } from './PlansCardView';
import { PlansKanbanView } from './PlansKanbanView';
import { PlanModals, useModal } from './modals';
import { mapPlan, tabCounts } from './derive';

const VIEWS = ['Board', 'Cards'] as const;

export function PlansRoute() {
  const [view, setView] = useState<(typeof VIEWS)[number]>('Board');
  const resource = usePlans();
  const modal = useModal();
  const readOnly = useReadOnly();

  const plans =
    resource.status === 'data' ? resource.data.filter(p => !p.archived).map(mapPlan) : null;
  const counts = plans && tabCounts(plans);
  const handlers = readOnly ? {} : { openReview: modal.openReview, openArchive: modal.openArchive };
  const View = view === 'Cards' ? PlansCardView : PlansKanbanView;

  return (
    <>
      <Chrome
        title="Plans"
        crumbs={[{ label: 'workspace', href: '/' }, 'plans']}
        tabs={[...VIEWS]}
        activeTab={VIEWS.indexOf(view)}
        onTabSelect={i => setView(VIEWS[i] ?? 'Board')}
        right={
          <>
            {counts && (
              <div className="flex items-center gap-3 font-mono text-xs" data-testid="plan-counts">
                <span data-testid="count-all">All {counts.all}</span>
                <span className="text-ink-3" data-testid="count-active">
                  Active {counts.active}
                </span>
                <span className="text-ink-3" data-testid="count-drafts">
                  Drafts {counts.drafts}
                </span>
              </div>
            )}
            <Button kind="primary" size="sm" icon="plus" onClick={modal.openCreate}>
              Create plan
            </Button>
          </>
        }
      />
      <ResourceGate resource={resource} loadingLabel="Loading plans…">
        {() => <View plans={plans ?? []} {...handlers} />}
      </ResourceGate>
      <PlanModals modal={modal.modal} onClose={modal.close} />
    </>
  );
}
