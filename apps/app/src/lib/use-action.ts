import { useState } from 'react';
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
