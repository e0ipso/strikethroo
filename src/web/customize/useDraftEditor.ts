// `disk` must keep its identity until the observed content changes; `null` means the editor
// cannot represent it.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../data/api';
import {
  acknowledgeDisk,
  beginSave,
  commitSave,
  draftFlags,
  failSave,
  loadDisk,
  observeDisk,
  seedDraft,
  type DiskContent,
  type DraftState,
} from './draftState';

/** `saved` with a dirty draft means edits were typed while the save was in flight. */
type SaveState =
  | { phase: 'idle' }
  | { phase: 'saving' }
  | { phase: 'saved' }
  | { phase: 'error'; message: string };

export function useDraftEditor<D, K>(
  disk: DiskContent<D, K> | null,
  keyOf: (draft: D) => K,
  persist: (key: K) => Promise<void>
) {
  // `null` until the disk content has been representable at least once.
  const [state, setState] = useState<DraftState<D, K> | null>(() => disk && seedDraft(disk));
  const [save, setSave] = useState<SaveState>({ phase: 'idle' });

  useEffect(() => {
    setState(prev => (prev === null ? disk && seedDraft(disk) : observeDisk(prev, disk, keyOf)));
  }, [disk, keyOf]);

  const flags = useMemo(() => state && draftFlags(state, keyOf), [state, keyOf]);
  const saving = save.phase === 'saving';

  // Editing after a saved or failed message clears that feedback.
  const setDraft = useCallback((update: (draft: D) => D) => {
    setState(prev => prev && { ...prev, draft: update(prev.draft) });
    setSave(prev => (prev.phase === 'idle' || prev.phase === 'saving' ? prev : { phase: 'idle' }));
  }, []);

  const onSave = useCallback(async () => {
    if (!state || !flags?.dirty || saving) return;
    const submittedDraft = state.draft;
    const submitted = keyOf(submittedDraft);
    setState(prev => prev && beginSave(prev, submitted));
    setSave({ phase: 'saving' });
    try {
      await persist(submitted);
      setState(prev => prev && commitSave(prev, { key: submitted, adopt: () => submittedDraft }));
      setSave({ phase: 'saved' });
    } catch (err) {
      setState(prev => prev && failSave(prev));
      setSave({ phase: 'error', message: errorMessage(err) });
    }
  }, [state, flags?.dirty, saving, keyOf, persist]);

  const onLoadDisk = useCallback(() => {
    setState(prev => prev && loadDisk(prev));
    setSave({ phase: 'idle' });
  }, []);
  const onKeepEditing = useCallback(() => setState(prev => prev && acknowledgeDisk(prev)), []);

  return { state, flags, save, saving, setDraft, onSave, onLoadDisk, onKeepEditing };
}
