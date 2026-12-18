import { isRecord } from '@metro-labs/core/is-record';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, enrolledKey, type MetroApi } from '../connectors/metro-api.js';

const IMPORT_ANSWER_MAX = 16 * 1024 * 1024;
const IMPORT_TIMEOUT_MS = 60_000;

export interface ImportAnswer {
  imported: number;
  refused: number;
}

export interface MemoryApiDeps {
  owner: () => string | null;
  key: () => AgentKey | null;
  api: MetroApi;
}

class NotEnrolled extends Error {
  constructor() {
    super('This agent is not linked to its organization on metro.box yet, so its memory cannot be reached. Try again later.');
  }
}

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

function importAnswerOf(raw: unknown): ImportAnswer {
  if (!isRecord(raw) || !whole(raw.imported) || !Array.isArray(raw.refused)) throw new Error('api.metro.box sent an import answer Metro cannot read.');
  return { imported: raw.imported, refused: raw.refused.length };
}

export class MemoryApi {
  constructor(private readonly deps: MemoryApiDeps) {}

  enrolled(): AgentKey | null {
    return enrolledKey(this.deps, 'agent-memory');
  }

  async setUp(): Promise<ImportAnswer> {
    const key = this.enrolled();
    if (key === null) throw new NotEnrolled();
    return importAnswerOf(await agentCall(this.deps.api, key, '/api/agents/memory/import', { notes: [] }, { answerMax: IMPORT_ANSWER_MAX, timeoutMs: IMPORT_TIMEOUT_MS }));
  }
}
