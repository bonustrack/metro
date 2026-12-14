import { createContext, type ReactNode, useContext } from 'react';
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { ChatPart } from '@metro-labs/core/chat';
import { fetchWorkerParts } from '@metro-labs/client/api/chat-turns';
import { ChatFileContext } from './ChatFiles.js';
import { useBoxStatus } from '../../lib/chat-queries.js';
import { stepsAllowed, subWorkers, workerPathOf, workerTokens, type ChatWorker } from '../../lib/chat-workers.js';

const STEPS_POLL_MS = 3_000;

interface StepsSource {
  host: string | null;
  chat: string;
  ticket: () => string;
  known: boolean;
  allowed: boolean;
}

function useStepsSource(): StepsSource {
  const { host, chat, ticket } = useContext(ChatFileContext);
  const status = useBoxStatus(host);
  return { host, chat, ticket, known: status !== undefined, allowed: host !== null && stepsAllowed(status) };
}

const stepsKey = (source: StepsSource, worker: ChatWorker, working: boolean): unknown[] => ['chat-worker', source.host, source.chat, worker.agent, working];

function stepsQuery(source: StepsSource, worker: ChatWorker) {
  const working = worker.state === 'working';
  return {
    queryKey: stepsKey(source, worker, working),
    queryFn: () => fetchWorkerParts(source.host ?? '', worker.agent ?? '', source.ticket()),
    enabled: source.allowed && worker.agent !== null,
    refetchInterval: working ? STEPS_POLL_MS : (false as const),
    placeholderData: (kept: ChatPart[] | undefined, before: { queryKey: readonly unknown[] } | undefined) => (before?.queryKey[3] === worker.agent ? kept : undefined),
    retry: false,
  };
}

export interface StepsRead {
  pending: boolean;
  parts: ChatPart[] | undefined;
  error: Error | null;
}

const waiting = (source: StepsSource, worker: ChatWorker, read: { data: unknown; error: unknown }): boolean =>
  source.host !== null && worker.agent !== null && (!source.known || (source.allowed && read.data === undefined && read.error === null));

export function useSteps(worker: ChatWorker): StepsRead {
  const source = useStepsSource();
  const read = useQuery(stepsQuery(source, worker));
  return { pending: waiting(source, worker, read), parts: read.data, error: read.error };
}

export interface WorkerAt {
  path: string[];
  current: ChatWorker | undefined;
  parent: ChatWorker | null;
  pending: boolean;
  subs: ChatWorker[];
  tokens: number | null;
}

const NOWHERE: WorkerAt = { path: [], current: undefined, parent: null, pending: false, subs: [], tokens: null };

const WorkerAtContext = createContext<WorkerAt>(NOWHERE);

export const useWorkerAt = (): WorkerAt => useContext(WorkerAtContext);

const keptSteps = (client: QueryClient, source: StepsSource, worker: ChatWorker): ChatPart[] | undefined =>
  client.getQueryData<ChatPart[]>(stepsKey(source, worker, true)) ?? client.getQueryData<ChatPart[]>(stepsKey(source, worker, false));

function chainOf(client: QueryClient, source: StepsSource, workers: readonly ChatWorker[], path: readonly string[]): ChatWorker[] {
  const first = workers.find((worker) => worker.id === path[0]);
  const chain = first === undefined ? [] : [first];
  for (const id of path.slice(1)) {
    const parent = chain.at(-1);
    const parts = parent === undefined || chain.length === 0 ? undefined : keptSteps(client, source, parent);
    const next = parent === undefined || parts === undefined ? undefined : subWorkers(parts, parent).find((worker) => worker.id === id);
    if (next === undefined) break;
    chain.push(next);
  }
  return chain;
}

function useWorkerPath(workers: readonly ChatWorker[], worker: string | undefined): WorkerAt {
  const path = workerPathOf(worker);
  const client = useQueryClient();
  const source = useStepsSource();
  const chain = chainOf(client, source, workers, path);
  const reads = useQueries({ queries: chain.map((one) => stepsQuery(source, one)) });
  const deepest = chain.at(-1);
  const read = reads.at(-1);
  if (deepest === undefined || read === undefined) return { ...NOWHERE, path };
  if (chain.length < path.length) return { ...NOWHERE, path, pending: waiting(source, deepest, read) };
  const subs = subWorkers(read.data ?? [], deepest);
  return { path, current: deepest, parent: chain.at(-2) ?? null, pending: false, subs, tokens: workerTokens(chain, subs) };
}

export function WorkerScope({ workers, worker, children }: { workers: readonly ChatWorker[]; worker: string | undefined; children: ReactNode }): ReactNode {
  return <WorkerAtContext.Provider value={useWorkerPath(workers, worker)}>{children}</WorkerAtContext.Provider>;
}
