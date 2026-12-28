import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import { startsWorker } from '@metro-labs/core/chat-workers';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import type { ChatMessage, ChatModelUse, ChatSpend } from '@metro-labs/client/api/chats';
import { dollarsWords } from '@metro-labs/client/api/gateway-usage';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { isSubagent, oneLine, parsedInput, progressLine, stepWords, workerPart } from './chat-words.js';

export type WorkerState = 'working' | 'done' | 'failed' | 'stopped';

export interface ChatWorker {
  id: string;
  title: string;
  task: string | null;
  state: WorkerState;
  progress: string;
  at: number;
  since: number | null;
  ended: number | null;
  tokens: number | null;
  under: Record<string, number> | null;
  result: string | null;
  agent: string | null;
}

const ONE_WORKER_STOP_SINCE = '0.1.0-beta.362';

export const stopsAllWorkers = (status: ServerStatus): boolean => olderThan(status.version, ONE_WORKER_STOP_SINCE);

function inputField(input: string, key: string): string | null {
  const whole = parsedInput(input)?.[key];
  if (typeof whole === 'string') return whole;
  const cut = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(input)?.[1];
  if (cut === undefined) return null;
  try {
    const value: unknown = JSON.parse(`"${cut.replace(/\\+$/, (tail) => (tail.length % 2 === 0 ? tail : tail.slice(1)))}"`);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function stateOf(part: ToolPart, live: boolean): WorkerState {
  if (part.result !== null) return part.ok === false ? 'failed' : 'done';
  return live ? 'working' : 'stopped';
}

export const runsStill = (part: ToolPart): boolean => startsWorker(part.name) && part.result === null && part.since !== undefined;

const goesOn = (part: ToolPart, run: LiveWorker | undefined): boolean => run !== undefined || runsStill(part);

interface Times {
  at: number;
  since: number | null;
  ended: number | null;
}

function workerOf(part: ToolPart, live: boolean, { at, since, ended }: Times): ChatWorker {
  const state = stateOf(part, live);
  const title = oneLine(inputField(part.input, 'description') ?? '');
  return {
    id: part.id,
    title: title === '' ? 'Worker' : title,
    task: inputField(part.input, 'prompt'),
    state,
    progress: state === 'working' ? progressLine(part) : stepWords(part.steps),
    at,
    since: state === 'working' ? since : null,
    ended: state === 'working' ? null : ended,
    tokens: part.tokens ?? null,
    under: part.under ?? null,
    result: part.result,
    agent: part.worker ?? null,
  };
}

export function latestWorkerParts(messages: readonly ChatMessage[], liveParts: readonly ChatPart[]): Map<string, ToolPart> {
  const latest = new Map<string, ToolPart>();
  for (const part of messages.flatMap((message) => message.reply?.parts ?? [])) if (part.type === 'tool' && isSubagent(part.name)) latest.set(part.id, part);
  const stored = new Set(latest.keys());
  for (const part of liveParts) if (part.type === 'tool' && isSubagent(part.name) && !stored.has(part.id)) latest.set(part.id, part);
  return latest;
}

export function runningPart(part: ToolPart, running: LiveWorker | undefined): ToolPart {
  if (running === undefined) return part;
  return { ...part, result: null, ok: null, ...(running.steps === null ? {} : { steps: running.steps }), ...(running.now === null ? {} : { now: running.now }), thought: running.thought, ...(typeof running.tokens === 'number' ? { tokens: running.tokens } : {}), ...(running.under === undefined ? {} : { under: running.under }) };
}

function partTimes(messages: readonly ChatMessage[]): { started: Map<string, number>; ended: Map<string, number> } {
  const started = new Map<string, number>();
  const ended = new Map<string, number>();
  for (const message of messages) {
    for (const part of message.reply?.parts ?? []) {
      if (part.type !== 'tool') continue;
      if (!started.has(part.id)) started.set(part.id, message.at);
      ended.set(part.id, message.at);
    }
  }
  return { started, ended };
}

function wokenRun(part: ToolPart, resumed: ReadonlyMap<string, LiveWorker>): LiveWorker | undefined {
  const run = part.worker === undefined ? undefined : resumed.get(part.worker);
  return run === undefined || run.steps === null ? run : { ...run, steps: (part.steps ?? 0) + run.steps };
}

export function chatWorkers(messages: readonly ChatMessage[], liveParts: readonly ChatPart[], live: boolean, running: readonly LiveWorker[] = [], now = Date.now(), asked: number | null = null): ChatWorker[] {
  const going = new Map(running.map((worker) => [worker.id, worker]));
  const resumed = new Map(running.flatMap((worker) => (worker.worker === null ? [] : [[worker.worker, worker] as const])));
  const inReply = new Set(liveParts.flatMap((part) => (part.type === 'tool' ? [part.id] : [])));
  const { started, ended } = partTimes(messages);
  return [...latestWorkerParts(messages, liveParts).values()].map((part) => {
    const run = going.get(part.id) ?? wokenRun(part, resumed);
    const begun = started.get(part.id);
    const times = { at: begun ?? now, since: run?.since ?? part.since ?? begun ?? asked, ended: ended.get(part.id) ?? null };
    return workerOf(workerPart(runningPart(part, run)), goesOn(part, run) || (live && inReply.has(part.id)), times);
  });
}

export function subWorkers(parts: readonly ChatPart[], parent: ChatWorker): ChatWorker[] {
  const live = parent.state === 'working';
  const own = parts.filter((part): part is ToolPart => part.type === 'tool' && isSubagent(part.name));
  return own.map((part) => workerOf(workerPart(part), live, { at: parent.at, since: part.since ?? null, ended: null }));
}

export const workerPathOf = (worker: string | undefined): string[] => (worker === undefined ? [] : worker.split('/'));

const sum = (counts: readonly (number | null | undefined)[]): number => counts.reduce<number>((total, count) => total + (count ?? 0), 0);

export function workerTokens(chain: readonly ChatWorker[], subs: readonly ChatWorker[]): number | null {
  const [top] = chain;
  const worker = chain.at(-1);
  if (top === undefined || worker === undefined) return null;
  if (chain.length === 1) return top.tokens;
  if (top.under !== null && Object.hasOwn(top.under, worker.id)) return top.under[worker.id] ?? null;
  const seen = sum([worker.tokens, ...subs.map((sub) => sub.tokens)]);
  return seen > 0 ? seen : null;
}

export function chatTokens(messages: readonly ChatMessage[], workers: readonly ChatWorker[]): number | null {
  const total = sum(messages.map((message) => message.reply?.tokens)) + sum(workers.map((worker) => worker.tokens));
  return total > 0 ? total : null;
}

function underOf(agent: string, links: readonly { id: string | null; parent: string | null }[]): Set<string> {
  const under = new Set([agent]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const one of links) {
      if (one.id === null || one.parent === null || !under.has(one.parent) || under.has(one.id)) continue;
      under.add(one.id);
      grown = true;
    }
  }
  return under;
}

export function workerSpend(spend: ChatSpend | null, agent: string | null): number | null {
  if (spend === null || agent === null) return null;
  const under = underOf(agent, spend.workers);
  const micros = sum(spend.workers.filter((one) => under.has(one.id)).map((one) => one.micros));
  return micros > 0 ? micros : null;
}

export interface ModelUsed {
  model: string;
  provider: string | null;
  connection: string | null;
  calls: number;
  tokens: number;
  micros: number;
}

export const modelUsedKey = ({ connection, provider, model }: Pick<ModelUsed, 'connection' | 'provider' | 'model'>): string =>
  `${connection === null ? `provider:${provider ?? ''}` : `connection:${connection}`}\n${model}`;

function gathered(uses: readonly ChatModelUse[]): ModelUsed[] {
  const found = new Map<string, ModelUsed>();
  for (const { model, provider, connection, calls, tokens, micros } of uses) {
    const key = modelUsedKey({ connection, provider, model });
    const had = found.get(key);
    found.set(key, { model, provider, connection, calls: (had?.calls ?? 0) + calls, tokens: (had?.tokens ?? 0) + tokens, micros: (had?.micros ?? 0) + micros });
  }
  return [...found.values()].sort((a, b) => b.tokens - a.tokens || b.calls - a.calls || a.model.localeCompare(b.model));
}

export const chatModelsUsed = (uses: readonly ChatModelUse[]): ModelUsed[] => gathered(uses);

export function workerModelsUsed(uses: readonly ChatModelUse[], agent: string | null): ModelUsed[] {
  if (agent === null) return [];
  const under = underOf(agent, uses.map((one) => ({ id: one.worker, parent: one.parent })));
  return gathered(uses.filter((one) => one.worker !== null && under.has(one.worker)));
}

export const usageWords = (tokens: number, micros: number): string => (micros > 0 ? `${tokenWords(tokens)} · ${dollarsWords(micros)}` : tokenWords(tokens));

export function modelProviders(uses: readonly ChatModelUse[]): Map<string, string> {
  const providers = new Map<string, string>();
  for (const { model, provider } of gathered(uses)) if (provider !== null && !providers.has(model)) providers.set(model, provider);
  return providers;
}

export function modelNames(messages: readonly ChatMessage[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) if (message.role === 'user' && message.model !== null) names.set(message.model.id, message.model.name);
  return names;
}

export function tokenWords(tokens: number): string {
  if (tokens < 1_000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1_000).toFixed(tokens < 100_000 ? 1 : 0)}k`;
  return `${(tokens / 1_000_000).toFixed(tokens < 100_000_000 ? 1 : 0)}M`;
}

export function shownWorkers(workers: readonly ChatWorker[]): ChatWorker[] {
  const running = workers.filter((worker) => worker.state === 'working');
  const ended = workers.filter((worker) => worker.state !== 'working').sort((a, b) => (b.ended ?? 0) - (a.ended ?? 0));
  return [...running, ...ended];
}

export const WORKER_WORDS: Record<WorkerState, string> = { working: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped before it finished' };
