import { createContext, useContext } from 'react';
import { routeHash } from '@metro-labs/client/route';
import { go } from './nav.js';

type OpenWorker = (worker: string | undefined) => void;

export const HeldWorkerContext = createContext<OpenWorker | null>(null);

export interface WorkerNav {
  open: OpenWorker;
  to: (worker: string) => string | (() => void);
}

export function useWorkerNav(chat: string): WorkerNav {
  const held = useContext(HeldWorkerContext);
  if (held !== null) return { open: held, to: (worker) => () => { held(worker); } };
  return {
    open: (worker) => { go({ kind: 'chat', id: chat, worker }); },
    to: (worker) => routeHash({ kind: 'chat', id: chat, worker }),
  };
}
