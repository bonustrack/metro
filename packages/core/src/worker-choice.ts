import type { RunnerRuntime } from './runner-link.js';
import { chatModelOf } from './chat.js';
import { isRecord } from './is-record.js';

export const WORKER_SCOPE_HEADER = 'x-metro-worker-scope';
export const WORKER_MODELS_PATH = '/v1/worker-models';
export const WORKER_TYPE = 'metro-model';
export const WORKER_MODEL = 'metro-worker-choice';
export const WORKER_PREFIX = 'Metro model: ';

const CHOICE = /^[a-z]+:[!-~]{1,256}$/;

export function workerChoice(prompt: unknown): string | null {
  if (typeof prompt !== 'string' || !prompt.startsWith(WORKER_PREFIX)) return null;
  const end = prompt.indexOf('\n');
  const id = prompt.slice(WORKER_PREFIX.length, end < 0 ? undefined : end).trim();
  return CHOICE.test(id) ? id : null;
}

export type WorkerRuntime = 'claude' | RunnerRuntime;

export interface WorkerStart {
  choice: string;
  connection: string;
  model: string;
  runtime: WorkerRuntime;
}

const RUNTIMES: readonly unknown[] = ['claude', 'codex', 'agy'];
const isRuntime = (raw: unknown): raw is WorkerRuntime => RUNTIMES.includes(raw);

export function workerStartOf(raw: unknown): WorkerStart | null {
  const pick = chatModelOf(raw);
  if (pick === null || !isRecord(raw) || typeof raw.choice !== 'string' || !isRuntime(raw.runtime)) return null;
  return { ...pick, choice: raw.choice, runtime: raw.runtime };
}
