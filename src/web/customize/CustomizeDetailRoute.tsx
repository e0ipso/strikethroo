import { useCallback, useMemo } from 'react';
import { Chrome } from '../components/Chrome';
import { Button } from '../components/primitives';
import { LoadingSurface, NotFoundSurface, ResourceGate } from '../components/StateSurface';
import { useConfig, useReadOnly, saveConfigFile, type ConfigFile } from '../data/api';
import { cn } from '../vendor/utils/cn';
import { MarkdownEditor } from './MarkdownEditor';
import { DiskConflictBanner, RefreshErrorBanner } from './DiskConflictBanner';
import { useDraftEditor } from './useDraftEditor';
import { useTheme } from '../theme/ThemeProvider';
import type { ConfigKind } from './ConfigCardGrid';

const isConfigKind = (k: string): k is ConfigKind => k === 'hooks' || k === 'templates';

function ConfigNotFound({ kind, id }: { kind: string; id: string }) {
  return (
    <>
      <Chrome
        title="File not found"
        crumbs={['workspace', 'config', { label: 'all', href: '/customize' }, kind, id]}
      />
      <NotFoundSurface>
        No <strong className="text-ink-2">{kind}</strong> file{' '}
        <strong className="text-ink-2">{id}</strong> exists in this workspace.
      </NotFoundSurface>
    </>
  );
}

const identity = (content: string): string => content;

// Keyed per file, so a different file starts from a fresh state.
function LoadedEditor({
  kind,
  file,
  readError,
}: {
  kind: ConfigKind;
  file: ConfigFile;
  readError?: Error;
}) {
  const { resolved } = useTheme();
  const readOnly = useReadOnly();
  const disk = useMemo(() => ({ key: file.content, adopt: () => file.content }), [file.content]);
  const persist = useCallback(
    (content: string) => saveConfigFile(kind, file.id, content),
    [kind, file.id]
  );
  const editor = useDraftEditor(disk, identity, persist);
  const { save, saving, setDraft } = editor;
  // The disk content here is always representable, so the state is never null.
  const draft = editor.state?.draft ?? file.content;
  const { dirty = false, conflictVisible = false } = editor.flags ?? {};
  const onChange = useCallback((next: string) => setDraft(() => next), [setDraft]);

  const kindLabel = kind === 'hooks' ? 'hook' : 'template';

  const status =
    save.phase === 'error'
      ? `save failed: ${save.message}`
      : saving
        ? 'saving…'
        : dirty
          ? 'unsaved changes'
          : save.phase === 'saved'
            ? 'saved'
            : 'no changes';

  return (
    <>
      <Chrome
        titleStyle={{ paddingTop: 18 }}
        title={`${file.id} ${kindLabel}`}
        crumbs={['workspace', 'config', { label: kind, href: '/customize' }, file.id]}
        right={
          readOnly ? undefined : (
            <>
              <span
                className={cn(
                  'font-sans text-sm',
                  save.phase !== 'error' && !saving && dirty ? 'font-bold' : 'font-normal',
                  save.phase === 'error' ? 'text-dalia-deep' : 'text-ink-3'
                )}
              >
                {status}
              </span>
              <Button
                kind="primary"
                size="sm"
                icon="check"
                onClick={dirty && !saving ? editor.onSave : undefined}
              >
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </>
          )
        }
      />
      {readError && <RefreshErrorBanner error={readError} />}
      {conflictVisible && (
        <DiskConflictBanner
          fileLabel={file.relPath}
          canLoad
          onLoad={editor.onLoadDisk}
          onKeep={editor.onKeepEditing}
        />
      )}
      {file.description && (
        <p className="m-0 px-7 py-3 font-sans text-sm text-ink-3">{file.description}</p>
      )}
      <div className="flex-1 min-h-0 overflow-auto">
        <MarkdownEditor
          value={draft}
          onChange={onChange}
          readOnly={readOnly}
          theme={resolved}
          fallback={<LoadingSurface label="Loading editor…" />}
        />
      </div>
    </>
  );
}

export function CustomizeDetailRoute({ kind, id }: { kind: string; id: string }) {
  return (
    <ResourceGate resource={useConfig()} loadingLabel="Loading config…">
      {(config, readError) => {
        const file = isConfigKind(kind) ? config[kind].find(f => f.id === id) : undefined;
        if (!isConfigKind(kind) || !file) return <ConfigNotFound kind={kind} id={id} />;
        return (
          <LoadedEditor key={`${kind}/${file.id}`} kind={kind} file={file} readError={readError} />
        );
      }}
    </ResourceGate>
  );
}
