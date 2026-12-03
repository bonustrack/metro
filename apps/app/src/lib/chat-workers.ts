import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { isSubagent, oneLine, parsedInput, progressLine, stepWords } from './chat-words.js';

export type WorkerState = 'working' | 'done' | 'failed' | 'stopped';

export interface ChatWorker {
  id: string;
  title: string;
  task: string | null;
  state: WorkerState;
  progress: string;
  steps: string;
  result: string | null;
  agent: string | null;
}

const WORKER_STEPS_SINCE = '0.1.0-beta.345';

export const stepsAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, WORKER_STEPS_SINCE);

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

function workerOf(part: ToolPart, live: boolean): ChatWorker {
  const state = stateOf(part, live);
  const title = oneLine(inputField(part.input, 'description') ?? '');
  return {
    id: part.id,
    title: title === '' ? 'Worker' : title,
    task: inputField(part.input, 'prompt'),
    state,
    progress: state === 'working' ? progressLine(part) : stepWords(part.steps),
    steps: stepWords(part.steps),
    result: part.result,
    agent: part.worker ?? null,
  };
}

const workersIn = (parts: readonly ChatPart[], live: boolean): ChatWorker[] =>
  parts.flatMap((part) => (part.type === 'tool' && isSubagent(part.name) ? [workerOf(part, live)] : []));

export function chatWorkers(messages: readonly ChatMessage[], liveParts: readonly ChatPart[], live: boolean): ChatWorker[] {
  const stored = messages.flatMap((message) => workersIn(message.reply?.parts ?? [], false));
  const seen = new Set(stored.map((worker) => worker.id));
  return [...stored, ...workersIn(liveParts, live).filter((worker) => !seen.has(worker.id))];
}

export const WORKER_WORDS: Record<WorkerState, string> = { working: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped before it finished' };
