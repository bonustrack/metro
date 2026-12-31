import { useState } from 'react';
import { queryError } from './queries.js';

export interface Switches {
  pending: Readonly<Record<string, boolean>>;
  error: { key: string; text: string } | null;
  turn: (key: string, on: boolean, save: () => Promise<void>, failure: string) => void;
}

export function useSwitches(): Switches {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<Switches['error']>(null);
  const turn: Switches['turn'] = (key, on, save, failure) => {
    if (pending[key] !== undefined) return;
    setPending((held) => ({ ...held, [key]: on }));
    setError(null);
    save()
      .catch((err: unknown) => { setError({ key, text: queryError(err, failure) }); })
      .finally(() => { setPending((held) => Object.fromEntries(Object.entries(held).filter(([one]) => one !== key))); });
  };
  return { pending, error, turn };
}
