import { useRef, useState, type ReactNode } from 'react';
import { Button, Chip, Icon, LABEL, Modal, type IconName } from '../components/primitives';
import { planMdPath, type PlanView } from './derive';
import { cn } from '../vendor/utils/cn';
import { copyToClipboard } from '../vendor/utils/clipboard';
import { useCapabilities, launchSelfReview, archivePlan, type MutationResult } from '../data/api';

const MODAL_HINT = 'mt-4 text-base leading-normal text-ink-3';
const MODAL_LINK = 'text-dalia-dark';

const CREATE_ARGS = 'Add a Stripe customer-portal webhook with idempotent handling';
const SELF_REVIEW_URL = 'https://github.com/e0ipso/self-review';

const MODAL_CMD_COPY =
  'ml-auto inline-flex items-center gap-1.5 rounded border-0 bg-white/5 px-2 py-1 font-[inherit] text-sm text-deep-3 cursor-pointer transition-[background,color,transform] duration-100 hover:bg-white/15 hover:text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dalia active:scale-95 active:bg-white/20';
const MODAL_CMD_COPY_COPIED = 'text-dalia bg-white/10 hover:text-dalia hover:bg-white/10';

function CmdCopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const onClick = () => {
    void copyToClipboard(value).then((ok: boolean) => {
      if (!ok) return;
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      className={cn(MODAL_CMD_COPY, copied && MODAL_CMD_COPY_COPIED)}
      onClick={onClick}
      aria-label={copied ? 'Copied to clipboard' : 'Copy command to clipboard'}
    >
      <Icon name={copied ? 'check' : 'copy'} size={11} />
      {copied ? 'copied' : 'copy'}
    </button>
  );
}

/** Copies exactly the text it displays. */
function CommandBlock({
  label,
  prompt,
  command,
  args,
  argsClassName,
}: {
  label: string;
  prompt: string;
  command: string;
  args: string;
  argsClassName?: string;
}) {
  return (
    <>
      <div className={cn(LABEL, 'mt-5 mb-1.5')}>{label}</div>
      <div className="relative mt-2 flex items-center gap-2.5 rounded-lg bg-deep px-4 py-3.5 font-mono text-base text-cream dark:text-ink">
        <span className="select-none text-dalia">{prompt}</span>
        <span className={argsClassName}>
          <span className="font-medium text-dalia">{command}</span> {args}
        </span>
        <CmdCopyButton value={`${command} ${args}`} />
      </div>
    </>
  );
}

function SelfReviewLink() {
  return (
    <a href={SELF_REVIEW_URL} target="_blank" rel="noreferrer" className={MODAL_LINK}>
      self-review
    </a>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error == null ? null : (
    <p className={cn(MODAL_HINT, 'text-danger')} role="alert">
      {error}
    </p>
  );
}

function usePendingAction(
  run: () => Promise<MutationResult>,
  fallback: string,
  onClose: () => void
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = () => {
    setPending(true);
    setError(null);
    void run().then(result => {
      if (result.ok) {
        onClose();
        return;
      }
      setPending(false);
      setError(result.error ?? fallback);
    });
  };
  return { pending, error, start };
}

/** The archive variant carries the composite `name` the request is addressed by. */
type ModalState =
  | { kind: 'create' }
  | { kind: 'review'; path: string }
  | { kind: 'archive'; name: string; id: number; title: string }
  | null;

export function useModal() {
  const [modal, setModal] = useState<ModalState>(null);
  return {
    modal,
    openCreate: () => setModal({ kind: 'create' }),
    openReview: (path: string) => setModal({ kind: 'review', path }),
    openArchive: (name: string, id: number, title: string) =>
      setModal({ kind: 'archive', name, id, title }),
    close: () => setModal(null),
  };
}

function CreatePlanModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      eyebrow="New plan"
      title="Start a plan in your assistant"
      onClose={onClose}
      actions={
        <>
          <Button
            kind="outline"
            size="sm"
            icon="copy"
            onClick={() => copyToClipboard(`st-create-plan ${CREATE_ARGS}`)}
          >
            Copy command
          </Button>
          <Button kind="primary" size="sm" onClick={onClose}>
            Got it
          </Button>
        </>
      }
    >
      <p className="m-0">
        Plans aren&apos;t created from this app — they&apos;re produced by the{' '}
        <Chip>st-create-plan</Chip> skill running inside your AI assistant. Describe the work order
        and the skill writes a <Chip>plan.md</Chip> to your workspace.
      </p>

      <CommandBlock
        label="Example — in your assistant"
        prompt="›"
        command="st-create-plan"
        args={CREATE_ARGS}
      />

      <p className={MODAL_HINT}>
        The plan lands at <Chip>.ai/strikethroo/plans/NN--slug/plan-NN--slug.md</Chip> and appears
        here. Review and edit it before running <Chip>st-generate-tasks</Chip>.
      </p>
    </Modal>
  );
}

// Launch appears only once availability is confirmed; the command stays as a copyable fallback.
function ReviewPlanModal({ path, onClose }: { path?: string; onClose: () => void }) {
  const planPath = path || planMdPath({ name: '' });
  const caps = useCapabilities();
  const launch = usePendingAction(
    () => launchSelfReview(planPath),
    'Failed to launch self-review.',
    onClose
  );

  if (caps.status === 'data' && !caps.data.selfReview) {
    return <ReviewPlanUnavailable onClose={onClose} />;
  }
  const available = caps.status === 'data' && caps.data.selfReview;

  return (
    <Modal
      eyebrow="Review plan"
      title="Review this plan before tasks are generated"
      onClose={onClose}
      actions={
        available ? (
          <Button
            kind="dalia"
            size="sm"
            icon="review"
            onClick={launch.pending ? undefined : launch.start}
          >
            {launch.pending ? 'Launching…' : 'Launch self-review'}
          </Button>
        ) : undefined
      }
    >
      <p className="m-0">
        Open the plan in <SelfReviewLink /> — a local desktop reviewer. Read the rendered markdown,
        leave inline comments on specific sections, and it writes structured XML you can hand back
        to your assistant.
      </p>

      <CommandBlock
        label="Run in your terminal"
        prompt="$"
        command="self-review"
        args={planPath}
        argsClassName="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
      />

      <ErrorLine error={launch.error} />

      <p className={MODAL_HINT}>
        When the review window closes, feed the resulting <Chip>review.xml</Chip> back to your
        assistant (e.g. via <Chip>st-refine-plan</Chip>) and then run <Chip>st-generate-tasks</Chip>
        .
      </p>
    </Modal>
  );
}

function ReviewPlanUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      eyebrow="Review plan"
      title="Review plans locally with self-review"
      onClose={onClose}
      actions={
        <>
          <Button kind="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <a
            // The dalia `sm` button surface on a link.
            className="inline-flex items-center gap-2 rounded-md border-0 bg-dalia-dark px-2.5 py-1.5 font-sans text-sm font-medium whitespace-nowrap text-cream shadow-sm cursor-pointer transition-[transform,box-shadow] duration-150 ease-out"
            href={SELF_REVIEW_URL}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="arrow" size={13} style={{ marginLeft: -2 }} />
            Get self-review
          </a>
        </>
      }
    >
      <p className="m-0">
        <SelfReviewLink /> is a local desktop reviewer for your plans. It renders the plan markdown,
        lets you leave inline comments on specific sections, and writes structured{' '}
        <Chip>review.xml</Chip> you can hand straight back to your assistant — a tighter feedback
        loop than reviewing in a terminal or editor.
      </p>

      <p className={MODAL_HINT}>
        It isn&apos;t on your <Chip>PATH</Chip> yet. Install it, then re-open this dialog to launch
        a review directly from here. Once you have a <Chip>review.xml</Chip>, feed it back via{' '}
        <Chip>st-refine-plan</Chip> and run <Chip>st-generate-tasks</Chip>.
      </p>
    </Modal>
  );
}

function ArchivePlanModal({
  name,
  id,
  title,
  onClose,
}: {
  name: string;
  id: number;
  title: string;
  onClose: () => void;
}) {
  const archive = usePendingAction(() => archivePlan(name), 'Failed to archive plan.', onClose);

  return (
    <Modal
      eyebrow="Archive plan"
      title="Move this plan to the archive"
      onClose={onClose}
      actions={
        <>
          <Button kind="outline" size="sm" onClick={archive.pending ? undefined : onClose}>
            Cancel
          </Button>
          <Button
            kind="primary"
            size="sm"
            icon="archive"
            onClick={archive.pending ? undefined : archive.start}
          >
            {archive.pending ? 'Archiving…' : 'Archive plan'}
          </Button>
        </>
      }
    >
      <p className="m-0">
        Move plan <Chip>{id}</Chip> <strong>{title}</strong> to the archive? Its directory moves
        from <Chip>plans/</Chip> to <Chip>archive/</Chip> — no files are deleted or edited, only the
        location changes.
      </p>

      <ErrorLine error={archive.error} />

      <p className={MODAL_HINT}>
        Only plans where every task is complete can be archived. This is the one change this viewer
        makes to your workspace; the plan stays available under the Archive tab.
      </p>
    </Modal>
  );
}

export function PlanModals({
  modal,
  onClose,
}: {
  modal: ModalState;
  onClose: () => void;
}): ReactNode {
  if (!modal) return null;
  if (modal.kind === 'create') return <CreatePlanModal onClose={onClose} />;
  if (modal.kind === 'archive')
    return (
      <ArchivePlanModal name={modal.name} id={modal.id} title={modal.title} onClose={onClose} />
    );
  return <ReviewPlanModal path={modal.path} onClose={onClose} />;
}

/** Opens a plan modal; omitted on a read-only server. */
export interface PlanActionHandlers {
  openReview?: (path: string) => void;
  openArchive?: (name: string, id: number, title: string) => void;
}

export function PlanCardAction({
  plan,
  reviewLabel,
  className,
  openReview,
  openArchive,
}: PlanActionHandlers & { plan: PlanView; reviewLabel: string; className: string }) {
  let action: { label: string; icon: IconName; run: () => void } | null = null;
  if (plan.state === 'drafted' && openReview) {
    action = { label: reviewLabel, icon: 'review', run: () => openReview(planMdPath(plan)) };
  } else if (plan.state === 'done' && openArchive) {
    action = {
      label: 'Archive',
      icon: 'archive',
      run: () => openArchive(plan.name, plan.id, plan.title),
    };
  }
  if (!action) return null;
  const { label, icon, run } = action;
  return (
    <div className={className}>
      <span
        onClick={e => {
          e.stopPropagation();
          run();
        }}
      >
        <Button kind="outline" size="sm" icon={icon}>
          {label}
        </Button>
      </span>
    </div>
  );
}
