import { useRef, useState } from 'react';
import { logError } from './log.js';
import { queryError } from './queries.js';

interface Action {
  busy: boolean;
  error: string | null;
  setError: (error: string | null) => void;
  run: (job: () => Promise<unknown>, failure: string) => void;
}

export function useAction(): Action {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (job: () => Promise<unknown>, failure: string): void => {
    setBusy(true);
    setError(null);
    job()
      .catch((err: unknown) => {
        setError(queryError(err, failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, setError, run };
}

interface HeldDraft<T> {
  held: T | null;
  error: string | null;
  hold: (next: T) => void;
  save: (next: T) => void;
  closed: () => void;
}

export function useHeldDraft<T>(job: (next: T) => Promise<void> | null, failure: string, tag: string): HeldDraft<T> {
  const draft = useRef<T | null>(null);
  const [held, setHeld] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = (next: T): void => {
    const saving = job(next);
    if (saving === null) {
      setHeld(null);
      return;
    }
    setError(null);
    setHeld(next);
    saving
      .catch((err: unknown) => { setError(queryError(err, failure)); })
      .then(() => { setHeld(draft.current); })
      .catch(logError(tag));
  };
  const hold = (next: T): void => { draft.current = next; setHeld(next); };
  const closed = (): void => {
    const next = draft.current;
    draft.current = null;
    if (next !== null) save(next);
  };
  return { held, error, hold, save, closed };
}
