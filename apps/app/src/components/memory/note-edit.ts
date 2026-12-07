import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isStaleNote, type MemoryNoteDetail } from '@metro-labs/client/api/agent-memory';
import { placeCalls, type MemoryPlace } from '../../lib/memory-place.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { queryError } from '../../lib/queries.js';

export interface NoteEdit {
  editing: boolean;
  draft: string;
  busy: boolean;
  error: string | null;
  conflict: boolean;
  changed: boolean;
  start: () => void;
  change: (text: string) => void;
  cancel: () => void;
  save: () => void;
  reload: () => void;
}

interface Draft {
  text: string;
  base: number;
  from: string;
}

interface Outcome {
  busy: boolean;
  error: string | null;
  conflict: boolean;
}

const IDLE: Outcome = { busy: false, error: null, conflict: false };

export function useNoteEdit(place: MemoryPlace, detail: MemoryNoteDetail | undefined): NoteEdit {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(IDLE);
  const finish = (): void => {
    setDraft(null);
    setOutcome(IDLE);
  };
  const save = (): void => {
    if (draft === null || detail === undefined || outcome.busy) return;
    setOutcome({ ...IDLE, busy: true });
    placeCalls(place).save(detail.note.id, draft.base, draft.text)
      .then(() => refreshMemory(client))
      .then(finish)
      .catch((err: unknown) => {
        setOutcome(isStaleNote(err) ? { ...IDLE, conflict: true } : { ...IDLE, error: queryError(err, 'Could not save the note.') });
      });
  };
  const reload = (): void => {
    setOutcome({ ...IDLE, busy: true });
    refreshMemory(client)
      .then(finish)
      .catch((err: unknown) => {
        setOutcome({ ...IDLE, conflict: true, error: queryError(err, 'Could not reload the note.') });
      });
  };
  return {
    editing: draft !== null,
    draft: draft?.text ?? '',
    ...outcome,
    changed: draft !== null && draft.text !== draft.from,
    start: () => {
      if (detail === undefined || detail.text === null) return;
      setDraft({ text: detail.text, base: detail.note.revision, from: detail.text });
      setOutcome(IDLE);
    },
    change: (text) => {
      setDraft((now) => (now === null ? now : { ...now, text }));
    },
    cancel: () => {
      if (!outcome.busy) finish();
    },
    save,
    reload,
  };
}
