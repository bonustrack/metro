import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import type { ChatMessage } from '@metro-labs/client/api/chats';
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
  result: string | null;
  agent: string | null;
}

const WORKER_STEPS_SINCE = '0.1.0-beta.345';

export const stepsAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, WORKER_STEPS_SINCE);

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

function workerOf(part: ToolPart, live: boolean, at: number, since: number | null): ChatWorker {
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
  return { ...part, result: null, ok: null, ...(running.steps === null ? {} : { steps: running.steps }), ...(running.now === null ? {} : { now: running.now }) };
}

function startedAt(messages: readonly ChatMessage[]): Map<string, number> {
  const started = new Map<string, number>();
  for (const message of messages) for (const part of message.reply?.parts ?? []) if (part.type === 'tool' && !started.has(part.id)) started.set(part.id, message.at);
  return started;
}

export function chatWorkers(messages: readonly ChatMessage[], liveParts: readonly ChatPart[], live: boolean, running: readonly LiveWorker[] = [], now = Date.now(), asked: number | null = null): ChatWorker[] {
  const going = new Map(running.map((worker) => [worker.id, worker]));
  const inReply = new Set(liveParts.flatMap((part) => (part.type === 'tool' ? [part.id] : [])));
  const started = startedAt(messages);
  return [...latestWorkerParts(messages, liveParts).values()].map((part) => {
    const run = going.get(part.id);
    return workerOf(workerPart(runningPart(part, run)), run !== undefined || (live && inReply.has(part.id)), started.get(part.id) ?? now, run?.since ?? started.get(part.id) ?? asked);
  });
}

export const WORKER_WORDS: Record<WorkerState, string> = { working: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped before it finished' };
