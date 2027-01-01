import { useEffect } from 'react';
import { useStable } from './use-stable.js';

export type HeldStep = 'edit' | 'delete';

interface Held {
  steps: readonly HeldStep[];
  run: (step: HeldStep) => void;
}

const waiting = new Map<string, Held>();

export const heldSteps = (message: string): Held | null => waiting.get(message) ?? null;

export function holdSteps(message: string, held: Held): () => void {
  waiting.set(message, held);
  return () => {
    if (waiting.get(message) === held) waiting.delete(message);
  };
}

export function useHeldSteps(message: string, edit: boolean, remove: boolean, act: (step: HeldStep) => void): void {
  const run = useStable(act);
  useEffect(() => holdSteps(message, { steps: [...(edit ? ['edit' as const] : []), ...(remove ? ['delete' as const] : [])], run }), [message, edit, remove, run]);
}
