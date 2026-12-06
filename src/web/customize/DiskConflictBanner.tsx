import { useState } from 'react';
import { Button, Modal } from '../components/primitives';

const BANNER =
  'flex flex-wrap items-center gap-3 border-b border-border px-7 py-3 font-sans text-sm';

export function DiskConflictBanner({
  fileLabel,
  canLoad,
  onLoad,
  onKeep,
}: {
  fileLabel: string;
  canLoad: boolean;
  onLoad: () => void;
  onKeep: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <div
        data-testid="config-disk-conflict"
        role="alert"
        className={`${BANNER} bg-dalia-bg text-ink-2`}
      >
        <span className="min-w-48 flex-1">
          <strong className="text-ink">{fileLabel}</strong> changed on disk while you have unsaved
          edits. Saving overwrites the disk version.
          {!canLoad && ' The disk version cannot be shown in this form.'}
        </span>
        {canLoad && (
          <Button size="sm" onClick={() => setConfirming(true)}>
            Load disk version
          </Button>
        )}
        <Button size="sm" kind="ghost" onClick={onKeep}>
          Keep editing
        </Button>
      </div>
      {confirming && (
        <Modal
          eyebrow="Changed on disk"
          title="Discard your edits?"
          onClose={() => setConfirming(false)}
          actions={
            <>
              <Button onClick={() => setConfirming(false)}>Cancel</Button>
              <Button
                kind="primary"
                onClick={() => {
                  setConfirming(false);
                  onLoad();
                }}
              >
                Discard and load
              </Button>
            </>
          }
        >
          <p>
            Your unsaved changes to <strong>{fileLabel}</strong> will be replaced with the version
            on disk.
          </p>
        </Modal>
      )}
    </>
  );
}

export function RefreshErrorBanner({ error }: { error: Error }) {
  return (
    <div data-testid="config-read-error" role="alert" className={`${BANNER} text-ink-2`}>
      <span className="min-w-48 flex-1">
        Live refresh failed. Your edits are kept; the next successful refresh clears this.
        <span className="ml-2 font-mono text-xs text-ink-4">{error.message}</span>
      </span>
    </div>
  );
}
