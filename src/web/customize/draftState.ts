// Draft, baseline, and disk kept apart for the config editors, compared through a key `K` (raw
// text or serialized YAML). `baseline` is the key last known to be persisted: the first load,
// then only the exact snapshot a successful save submitted.
//
// While a save is pending, disk observations are recorded, never adopted: the save's own write
// can arrive before its response, and adopting it would replace edits typed meanwhile (a revert
// to the old baseline reads clean). A disk change seen during the save may be another writer's,
// so `commitSave` keeps it unless it is the submission itself.

export interface DiskContent<D, K> {
  key: K;
  adopt: () => D;
}

export interface DraftState<D, K> {
  draft: D;
  baseline: K;
  /** The latest disk content; `null` when this editor cannot represent it. */
  disk: DiskContent<D, K> | null;
  /** The user chose to keep editing over the current `disk`. */
  acknowledged: boolean;
  /** The key of the snapshot a save is persisting; `null` between saves. */
  pending: K | null;
  /** `disk` changed since the pending save began. */
  observedDuringSave: boolean;
}

export interface DraftFlags {
  dirty: boolean;
  conflict: boolean;
  /** Never true while a save is pending: the disk may hold that save's own write. */
  conflictVisible: boolean;
}

const diskKey = <D, K>(state: DraftState<D, K>): K | null => state.disk?.key ?? null;

export function seedDraft<D, K>(disk: DiskContent<D, K>): DraftState<D, K> {
  return {
    draft: disk.adopt(),
    baseline: disk.key,
    disk,
    acknowledged: false,
    pending: null,
    observedDuringSave: false,
  };
}

export function draftFlags<D, K>(state: DraftState<D, K>, keyOf: (draft: D) => K): DraftFlags {
  const dirty = keyOf(state.draft) !== state.baseline;
  const conflict = dirty && diskKey(state) !== state.baseline;
  return {
    dirty,
    conflict,
    conflictVisible: conflict && !state.acknowledged && state.pending === null,
  };
}

/** Only a clean editor with no save in flight adopts new content; others record it. */
export function observeDisk<D, K>(
  state: DraftState<D, K>,
  disk: DiskContent<D, K> | null,
  keyOf: (draft: D) => K
): DraftState<D, K> {
  const key = disk?.key ?? null;
  if (key === diskKey(state)) return state;
  const observedDuringSave = state.pending !== null;
  if (key === state.baseline) return { ...state, disk, acknowledged: false, observedDuringSave };
  const dirty = keyOf(state.draft) !== state.baseline;
  if (!dirty && disk !== null && !observedDuringSave) return seedDraft(disk);
  return { ...state, disk, acknowledged: false, observedDuringSave };
}

/** A save still in flight stays pending: only its outcome may clear it. */
export function loadDisk<D, K>(state: DraftState<D, K>): DraftState<D, K> {
  return state.disk
    ? {
        ...seedDraft(state.disk),
        pending: state.pending,
        observedDuringSave: state.observedDuringSave,
      }
    : state;
}

export function beginSave<D, K>(state: DraftState<D, K>, submitted: K): DraftState<D, K> {
  return { ...state, pending: submitted, observedDuringSave: false };
}

// The baseline advances to the submitted snapshot, so edits typed during the request stay dirty.
// A read that raced ahead of this save's write is cleared by the watcher's next pass.
export function commitSave<D, K>(
  state: DraftState<D, K>,
  submitted: DiskContent<D, K>
): DraftState<D, K> {
  const keepDisk = state.observedDuringSave && diskKey(state) !== submitted.key;
  return {
    ...state,
    baseline: submitted.key,
    disk: keepDisk ? state.disk : submitted,
    acknowledged: false,
    pending: null,
    observedDuringSave: false,
  };
}

export function failSave<D, K>(state: DraftState<D, K>): DraftState<D, K> {
  return state.pending === null ? state : { ...state, pending: null, observedDuringSave: false };
}

export function acknowledgeDisk<D, K>(state: DraftState<D, K>): DraftState<D, K> {
  return state.acknowledged ? state : { ...state, acknowledged: true };
}
