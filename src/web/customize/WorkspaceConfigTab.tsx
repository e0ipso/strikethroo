// Drafts are keyed by the serialized YAML, so a reparse that dumps identically is not a conflict.
// A managed section the form cannot represent blocks form saves instead of being rewritten.

import { useCallback, useMemo, type ReactNode } from 'react';
import { Button, Chip } from '../components/primitives';
import { saveConfigFile, useReadOnly, type ConfigFile } from '../data/api';
import { cn } from '../vendor/utils/cn';
import { SUPPORTED_HARNESSES, type Harness } from '../../types';
import { DiskConflictBanner, RefreshErrorBanner } from './DiskConflictBanner';
import type { DiskContent } from './draftState';
import { useDraftEditor } from './useDraftEditor';
import {
  parseWorkspaceConfig,
  serializeWorkspaceConfig,
  validateHarnessForm,
  validateRoutingForm,
  type CodeReviewForm,
  type HarnessArgsEntry,
  type HarnessArgsForm,
  type RoutingForm,
  type RoutingProfileForm,
  type RoutingTargetForm,
} from './configYaml';

// No width: clsx does not resolve Tailwind conflicts, so it could beat the per-field width.
const FIELD =
  'rounded-md bg-cream-mid px-2.5 py-1.5 font-sans text-sm text-ink ring-1 ring-inset ring-border-soft outline-none focus:bg-cream focus:ring-2 focus:ring-ink placeholder:text-ink-3';

const ROW_BUTTON =
  'rounded px-1.5 py-1 text-ink-3 ring-1 ring-border-soft hover:text-ink disabled:opacity-30';
const HELP = 'max-w-3xl font-sans text-sm leading-relaxed text-ink-2';

const EMPTY_TARGET: RoutingTargetForm = { model: '', harness: '', reasoningEffort: '' };

/** The managed sections, plus the parsed document whose other sections a save keeps. */
interface ConfigDraft {
  harnesses: HarnessArgsForm;
  routing: RoutingForm;
  codeReview: CodeReviewForm;
  document: Record<string, unknown>;
}

const keyOf = (draft: ConfigDraft): string =>
  serializeWorkspaceConfig(draft.document, draft.harnesses, draft.routing, draft.codeReview);

type DiskView =
  | { kind: 'parsed'; disk: DiskContent<ConfigDraft, string> }
  | { kind: 'unsupported'; message: string };

const viewDisk = (content: string): DiskView => {
  const parsed = parseWorkspaceConfig(content);
  if (parsed.kind === 'unsupported') return parsed;
  const { harnesses, routing, codeReview, document } = parsed;
  const draft: ConfigDraft = { harnesses, routing, codeReview, document };
  return { kind: 'parsed', disk: { key: keyOf(draft), adopt: () => draft } };
};

function move<T>(array: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= array.length) return array;
  const next = [...array];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item as T);
  return next;
}

const replaceAt = <T,>(array: T[], index: number, item: T): T[] =>
  array.map((x, i) => (i === index ? item : x));
const removeAt = <T,>(array: T[], index: number): T[] => array.filter((_, i) => i !== index);

function RowControls<T>({
  noun,
  list,
  index,
  onChange,
}: {
  noun: string;
  list: T[];
  index: number;
  onChange: (next: T[]) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 font-mono text-xs">
      <button
        type="button"
        aria-label={`Move ${noun} up`}
        className={ROW_BUTTON}
        disabled={index === 0}
        onClick={() => onChange(move(list, index, -1))}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label={`Move ${noun} down`}
        className={ROW_BUTTON}
        disabled={index === list.length - 1}
        onClick={() => onChange(move(list, index, 1))}
      >
        ↓
      </button>
      <button
        type="button"
        aria-label={`Remove ${noun}`}
        className={ROW_BUTTON}
        onClick={() => onChange(removeAt(list, index))}
      >
        ✕
      </button>
    </div>
  );
}

function RowNumber({ index }: { index: number }) {
  return <span className="w-5 shrink-0 text-right font-mono text-xs text-ink-3">{index + 1}.</span>;
}

function Checkbox({
  label,
  checked,
  onChange,
  testId,
  describedBy,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
  describedBy?: string;
}) {
  return (
    <label className="flex items-center gap-2 font-sans text-sm text-ink">
      <input
        data-testid={testId}
        type="checkbox"
        className="size-4 accent-ink"
        aria-describedby={describedBy}
        checked={checked}
        onChange={e => onChange(e.target.checked)}
      />
      <span className="font-medium">{label}</span>
    </label>
  );
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function TargetRow({
  targets,
  index,
  onChange,
}: {
  targets: RoutingTargetForm[];
  index: number;
  onChange: (next: RoutingTargetForm[]) => void;
}) {
  const target = targets[index] as RoutingTargetForm;
  const set = (patch: Partial<RoutingTargetForm>) =>
    onChange(replaceAt(targets, index, { ...target, ...patch }));
  return (
    <div data-testid="routing-target-row" className="flex items-center gap-2">
      <RowNumber index={index} />
      <select
        data-testid="routing-target-harness"
        aria-label="Harness"
        className={cn(FIELD, 'w-40 shrink-0 cursor-pointer')}
        value={target.harness}
        onChange={e => set({ harness: e.target.value })}
      >
        <option value="">current harness</option>
        {SUPPORTED_HARNESSES.map(harness => (
          <option key={harness} value={harness}>
            {harness}
          </option>
        ))}
      </select>
      <input
        data-testid="routing-target-model"
        aria-label="Model identifier or family"
        className={cn(FIELD, 'min-w-0 flex-1 font-mono')}
        type="text"
        placeholder="model id or family, e.g. gpt-sol"
        value={target.model}
        onChange={e => set({ model: e.target.value })}
      />
      <input
        data-testid="routing-target-effort"
        aria-label="Reasoning effort (optional)"
        className={cn(FIELD, 'w-36 shrink-0 font-mono')}
        type="text"
        placeholder="effort (opt.)"
        value={target.reasoningEffort}
        onChange={e => set({ reasoningEffort: e.target.value })}
      />
      <RowControls noun="target" list={targets} index={index} onChange={onChange} />
    </div>
  );
}

function HarnessArgsCard({
  harness,
  entry,
  onChange,
}: {
  harness: Harness;
  entry: HarnessArgsEntry;
  onChange: (next: HarnessArgsEntry) => void;
}) {
  const args = entry.cliArgs;
  const setArgs = (next: string[]) => onChange({ cliArgs: next });

  return (
    <div
      data-testid="harness-args-card"
      data-harness={harness}
      className="flex flex-col gap-2 rounded-card bg-cream p-4 ring-1 ring-border-soft"
    >
      <h3 className="font-mono text-sm font-medium text-ink">{harness}</h3>
      {args.map((arg, index) => (
        <div key={index} className="flex items-center gap-2">
          <RowNumber index={index} />
          <input
            data-testid="harness-arg-input"
            aria-label={`${harness} argument ${index + 1}`}
            className={cn(FIELD, 'min-w-0 flex-1 font-mono')}
            type="text"
            placeholder="--exact-argument"
            value={arg}
            onChange={e => setArgs(replaceAt(args, index, e.target.value))}
          />
          <RowControls noun="argument" list={args} index={index} onChange={setArgs} />
        </div>
      ))}
      <div>
        <Button size="sm" icon="plus" onClick={() => setArgs([...args, ''])}>
          Add argument
        </Button>
      </div>
    </div>
  );
}

function ProfileCard({
  profile,
  onChange,
  onRemove,
}: {
  profile: RoutingProfileForm;
  onChange: (next: RoutingProfileForm) => void;
  onRemove: () => void;
}) {
  return (
    <div
      data-testid="routing-profile-card"
      className="flex flex-col gap-3 rounded-card bg-cream p-4 ring-1 ring-border-soft"
    >
      <div className="flex items-center gap-2">
        <input
          data-testid="routing-profile-name"
          aria-label="Profile name"
          className={cn(FIELD, 'w-full max-w-60 font-mono font-medium')}
          type="text"
          placeholder="profile-name"
          value={profile.name}
          onChange={e => onChange({ ...profile, name: e.target.value })}
        />
        <span className="flex-1" />
        <button
          type="button"
          data-testid="routing-remove-profile"
          className="rounded px-2 py-1 font-sans text-xs text-ink-3 ring-1 ring-border-soft hover:text-ink"
          onClick={onRemove}
        >
          Remove profile
        </button>
      </div>
      <textarea
        data-testid="routing-profile-description"
        aria-label="Profile description"
        className={cn(FIELD, 'w-full min-h-16 resize-y leading-relaxed')}
        placeholder="When does this profile apply? Describe the kind of work, its risk, and its complexity — the task-generation LLM classifies tasks against this text."
        value={profile.description}
        onChange={e => onChange({ ...profile, description: e.target.value })}
      />
      <div className="flex flex-col gap-2">
        <div className="font-sans text-xs font-medium text-ink-3">
          Dispatch targets — ordered by priority; the first eligible, non-avoided target is the
          default
        </div>
        {profile.targets.map((_, index) => (
          <TargetRow
            key={index}
            targets={profile.targets}
            index={index}
            onChange={targets => onChange({ ...profile, targets })}
          />
        ))}
        <div>
          <Button
            size="sm"
            icon="plus"
            onClick={() =>
              onChange({ ...profile, targets: [...profile.targets, { ...EMPTY_TARGET }] })
            }
          >
            Add target
          </Button>
        </div>
      </div>
    </div>
  );
}

function UnsupportedNotice({ relPath, message }: { relPath: string; message: string }) {
  return (
    <div className="flex max-w-3xl flex-col gap-2 p-7 font-sans text-sm text-ink-2" role="alert">
      <p>
        This form cannot safely edit the current <Chip>{relPath}</Chip>: {message}
      </p>
      <p className="text-ink-3">
        Edit the file directly on the filesystem; the form refuses to rewrite content it cannot
        represent.
      </p>
    </div>
  );
}

// Stays mounted across revalidations so typing survives a live re-read.
function ConfigForm({ file, readError }: { file: ConfigFile; readError?: Error }) {
  const view = useMemo(() => viewDisk(file.content), [file.content]);
  const persist = useCallback(
    (content: string) => saveConfigFile('workspace', file.id, content),
    [file.id]
  );
  const editor = useDraftEditor(view.kind === 'parsed' ? view.disk : null, keyOf, persist);
  const { state, flags, save, saving } = editor;
  const readOnly = useReadOnly();
  const model = state?.draft;
  const errors = useMemo(
    () =>
      model ? [...validateHarnessForm(model.harnesses), ...validateRoutingForm(model.routing)] : [],
    [model]
  );

  // A clean form has nothing to keep when the disk stops being representable.
  if (!state || !flags || !model || (!flags.dirty && state.disk === null)) {
    const message =
      view.kind === 'unsupported' ? view.message : 'the file on disk is no longer representable.';
    return <UnsupportedNotice relPath={file.relPath} message={message} />;
  }

  const { dirty, conflictVisible } = flags;
  const { harnesses, routing, codeReview } = model;
  const update = (patch: Partial<ConfigDraft>) => editor.setDraft(d => ({ ...d, ...patch }));
  const updateRouting = (patch: Partial<RoutingForm>) =>
    update({ routing: { ...routing, ...patch } });

  const status = saving
    ? 'Saving…'
    : save.phase === 'error'
      ? `Save failed: ${save.message}`
      : dirty
        ? errors.length > 0
          ? 'Fix the issues above to save.'
          : 'Unsaved changes.'
        : save.phase === 'saved'
          ? 'Saved.'
          : '';

  return (
    <>
      {readError && <RefreshErrorBanner error={readError} />}
      {conflictVisible && (
        <DiskConflictBanner
          fileLabel={file.relPath}
          canLoad={state.disk !== null}
          onLoad={editor.onLoadDisk}
          onKeep={editor.onKeepEditing}
        />
      )}
      {/* A disabled fieldset makes the whole form inert on a read-only server. */}
      <fieldset
        data-testid="workspace-config-form"
        disabled={readOnly}
        className="flex min-w-0 flex-col gap-5 p-7"
      >
        <div className={HELP}>
          <p>
            <Chip>{file.relPath}</Chip> is the workspace&apos;s single structured configuration
            file: every configurable feature claims one top-level section in it. This form edits the
            sections it understands and preserves the rest; saving rewrites the file, so
            hand-written comments are not kept.
          </p>
        </div>

        <FormSection title="Harness invocation arguments">
          <p className={HELP}>
            Every row is one exact argument passed verbatim to that CLI whenever Strikethroo spawns
            it, in the order shown. Values are never split on whitespace or shell-expanded, so a
            flag and its value are two separate rows. These arguments can grant broad authority —
            never put a credential or token here.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {SUPPORTED_HARNESSES.map(harness => (
              <HarnessArgsCard
                key={harness}
                harness={harness}
                entry={harnesses[harness]}
                onChange={next => update({ harnesses: { ...harnesses, [harness]: next } })}
              />
            ))}
          </div>
        </FormSection>

        <FormSection title="Code review">
          <Checkbox
            label="Enable code review"
            describedBy="code-review-help"
            checked={codeReview.enabled}
            onChange={enabled => update({ codeReview: { enabled } })}
          />
          <p id="code-review-help" className={HELP}>
            Off by default, including when this setting is absent from config.yaml. Turn it on to
            request a report-only review in a clean session after execution. The CODE_REVIEW.md hook
            supplies the review instructions and must also be present and nonempty.
          </p>
        </FormSection>

        <FormSection title="Execution routing">
          <Checkbox
            label="Enable execution routing"
            testId="routing-enabled"
            checked={routing.enabled}
            onChange={enabled => updateRouting({ enabled })}
          />
          <p className={HELP}>
            During task generation every task is classified into one of these profiles by its
            description. The profile is saved with the task; immediately before each delegation, one
            complete target is selected from that profile. Rejected targets join the task&apos;s
            avoid set before another selection attempt. Turning the switch off keeps the profiles
            below but stops them being used; an empty profile list also turns routing off.
          </p>

          <fieldset
            data-testid="routing-editor"
            disabled={!routing.enabled}
            className={cn('flex min-w-0 flex-col gap-3', !routing.enabled && 'opacity-50')}
          >
            <Checkbox
              label="Allow external harness execution"
              testId="allow-external-harness-execution"
              describedBy="external-harness-execution-help"
              checked={routing.allowExternalHarnessExecution}
              onChange={allowExternalHarnessExecution =>
                updateRouting({ allowExternalHarnessExecution })
              }
            />
            <p id="external-harness-execution-help" className={HELP}>
              Off by default, including when this setting is absent from config.yaml. Only targets
              using the orchestrator&apos;s harness are eligible, including targets with no harness
              specified. If none remain in the selected profile, tasks use the current
              harness&apos;s default model and reasoning. Turn this on to also allow targets on
              other harnesses. This applies to custom selectors too. Code review has its own opt-in
              above and runs in a clean session when enabled.
            </p>
            {routing.profiles.map((profile, index) => (
              <ProfileCard
                key={index}
                profile={profile}
                onChange={next =>
                  updateRouting({ profiles: replaceAt(routing.profiles, index, next) })
                }
                onRemove={() => updateRouting({ profiles: removeAt(routing.profiles, index) })}
              />
            ))}
            <div>
              <Button
                icon="plus"
                onClick={() =>
                  updateRouting({
                    profiles: [
                      ...routing.profiles,
                      { name: '', description: '', targets: [{ ...EMPTY_TARGET }] },
                    ],
                  })
                }
              >
                Add profile
              </Button>
            </div>

            <label className="mt-2 flex max-w-3xl flex-col gap-1.5 font-sans text-sm text-ink-2">
              <span className="font-medium text-ink">
                Custom dispatch selector script (optional)
              </span>
              <input
                data-testid="routing-resolver"
                className={cn(FIELD, 'w-full font-mono')}
                type="text"
                placeholder="./scripts/select-execution-target.cjs"
                value={routing.resolverScript}
                onChange={e => updateRouting({ resolverScript: e.target.value })}
              />
              <span className="text-xs text-ink-3">
                One repository-relative script for the whole configuration. At each selection
                attempt it receives one task, all eligible targets for its profile, and the
                accumulated avoid set, then returns one non-avoided target identifier. It never
                reclassifies tasks. Leave empty to use the first eligible, non-avoided target in
                configured order.
              </span>
            </label>
          </fieldset>
        </FormSection>

        {dirty && errors.length > 0 && (
          <ul
            data-testid="workspace-config-errors"
            role="alert"
            className="max-w-3xl list-disc rounded-card bg-cream-mid p-4 pl-8 font-sans text-sm text-ink-2 ring-1 ring-border-soft"
          >
            {errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
        )}

        {!readOnly && (
          <div className="flex items-center gap-3">
            <Button kind="primary" onClick={errors.length === 0 ? editor.onSave : undefined}>
              Save configuration
            </Button>
            <span
              data-testid="workspace-config-status"
              className={cn(
                'font-sans text-sm text-ink-3',
                dirty && !saving && save.phase !== 'error' && 'font-semibold text-ink-2'
              )}
              role={save.phase === 'error' ? 'alert' : undefined}
            >
              {status}
            </span>
          </div>
        )}
      </fieldset>
    </>
  );
}

export function WorkspaceConfigTab({
  workspace,
  readError,
}: {
  workspace: ConfigFile | null;
  readError?: Error;
}) {
  if (!workspace) {
    return (
      <div className="p-7 font-sans text-sm text-ink-3" role="alert">
        No <Chip>config/config.yaml</Chip> exists in this workspace. Re-run{' '}
        <Chip>npx strikethroo init</Chip> to create it.
      </div>
    );
  }

  return <ConfigForm file={workspace} readError={readError} />;
}
