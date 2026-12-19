import { filled, isRecord } from '../read.js';

interface WorkerSpend {
  id: string;
  parent: string | null;
  micros: number;
}

export interface ChatSpend {
  micros: number;
  workers: WorkerSpend[];
}

export interface ChatModelUse {
  worker: string | null;
  parent: string | null;
  connection: string | null;
  provider: string | null;
  model: string;
  calls: number;
  tokens: number;
  micros: number;
}

const microsOf = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

function toWorkerSpend(value: unknown): WorkerSpend | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  return { id: value.id, parent: typeof value.parent === 'string' ? value.parent : null, micros: microsOf(value.micros) };
}

export function toChatSpend(value: unknown): ChatSpend | null {
  if (!isRecord(value) || microsOf(value.micros) === 0) return null;
  const workers = Array.isArray(value.workers) ? value.workers.map(toWorkerSpend).filter((one): one is WorkerSpend => one !== null) : [];
  return { micros: microsOf(value.micros), workers };
}

const MODEL_USES_MAX = 500;

function toModelUse(value: unknown): ChatModelUse | null {
  if (!isRecord(value) || typeof value.model !== 'string' || value.model === '') return null;
  return { worker: filled(value.worker), parent: filled(value.parent), connection: filled(value.connection), provider: filled(value.provider), model: value.model, calls: microsOf(value.calls), tokens: microsOf(value.tokens), micros: microsOf(value.micros) };
}

export const toModelUses = (value: unknown): ChatModelUse[] =>
  (Array.isArray(value) ? value.slice(0, MODEL_USES_MAX) : []).map(toModelUse).filter((one): one is ChatModelUse => one !== null);
