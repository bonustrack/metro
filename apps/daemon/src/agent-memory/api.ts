import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, type MetroApi } from '../connectors/metro-api.js';
import { sha256Of } from './home.js';
import { importAnswerOf, type ImportAnswer } from './state.js';

const BASE = '/api/agents/memory/';
const MIB = 1024 * 1024;
const SYNC_ANSWER_MAX = 32 * MIB;
const SYNC_TIMEOUT_MS = 120_000;
const CHANGE_ANSWER_MAX = 4 * MIB;
const CHANGE_TIMEOUT_MS = 60_000;
const IMPORT_ANSWER_MAX = 16 * MIB;
const IMPORT_TIMEOUT_MS = 180_000;
const SPACING_MS = 1_000;
const HASH_RE = /^[0-9a-f]{64}$/;

export type MemoryAction = 'write' | 'edit' | 'delete' | 'move';
export type WriterKind = 'agent' | 'routine';

export interface SyncNote {
  id: string;
  path: string;
  revision: number;
  deleted: boolean;
  size: number;
  sha256: string | null;
  text: string | null;
}

export interface SyncAnswer {
  moved: boolean;
  set: string;
  seq: number;
  more: boolean;
  notes: SyncNote[];
}

export interface ImportEntry {
  path: string;
  text?: string;
  size?: number;
}

export interface MemoryApiDeps {
  owner: () => string | null;
  key: () => AgentKey | null;
  api: MetroApi;
  spacingMs?: number;
}

export class NotEnrolled extends Error {
  constructor() {
    super('This agent is not linked to its organization on metro.box yet, so its memory cannot be reached. Try again later.');
  }
}

const unreadable = (): Error => new Error('api.metro.box sent a memory note Metro cannot read.');
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

function liveText(raw: Record<string, unknown>, size: number): { sha256: string; text: string } {
  if (typeof raw.text !== 'string' || typeof raw.sha256 !== 'string') throw unreadable();
  const bytes = Buffer.from(raw.text, 'utf8');
  if (bytes.byteLength !== size || sha256Of(bytes) !== raw.sha256) throw new Error('api.metro.box sent a memory note that does not match its size or hash.');
  return { sha256: raw.sha256, text: raw.text };
}

export function syncNoteOf(raw: unknown): SyncNote {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string' || !isMemoryPath(raw.path) || !whole(raw.revision) || !whole(raw.size)) throw unreadable();
  const base = { id: raw.id, path: raw.path, revision: raw.revision, size: raw.size };
  if (raw.deleted === true) return { ...base, deleted: true, sha256: null, text: null };
  return { ...base, deleted: false, ...liveText(raw, raw.size) };
}

function syncAnswerOf(raw: Record<string, unknown>): SyncAnswer {
  if (typeof raw.moved !== 'boolean' || typeof raw.set !== 'string' || !HASH_RE.test(raw.set) || !whole(raw.seq) || !Array.isArray(raw.notes)) throw new Error('api.metro.box sent a memory answer Metro cannot read.');
  return { moved: raw.moved, set: raw.set, seq: raw.seq, more: raw.more === true, notes: raw.notes.map(syncNoteOf) };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class MemoryApi {
  private next = 0;

  constructor(private readonly deps: MemoryApiDeps) {}

  enrolled(): AgentKey | null {
    try {
      const key = this.deps.key();
      const owner = this.deps.owner();
      return key !== null && owner !== null && key.enrollment?.organization === owner ? key : null;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the agent key could not be read');
      return null;
    }
  }

  private async slot(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + (this.deps.spacingMs ?? SPACING_MS);
    if (at > now) await pause(at - now);
  }

  private async call(name: string, body: Record<string, unknown>, answerMax: number, timeoutMs: number): Promise<Record<string, unknown>> {
    const key = this.enrolled();
    if (key === null) throw new NotEnrolled();
    await this.slot();
    return agentCall(this.deps.api, key, `${BASE}${name}`, body, { answerMax, timeoutMs });
  }

  async sync(have: number, timeoutMs = SYNC_TIMEOUT_MS): Promise<SyncAnswer> {
    return syncAnswerOf(await this.call('sync', { have }, SYNC_ANSWER_MAX, timeoutMs));
  }

  async change(action: MemoryAction, body: Record<string, unknown>, kind: WriterKind): Promise<SyncNote> {
    const answer = await this.call(action, { ...body, kind }, CHANGE_ANSWER_MAX, CHANGE_TIMEOUT_MS);
    return syncNoteOf(answer.note);
  }

  async importNotes(notes: readonly ImportEntry[]): Promise<ImportAnswer> {
    const answer = importAnswerOf(await this.call('import', { notes }, IMPORT_ANSWER_MAX, IMPORT_TIMEOUT_MS));
    if (answer === null) throw new Error('api.metro.box sent an import answer Metro cannot read.');
    return answer;
  }
}
