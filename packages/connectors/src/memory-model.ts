import type { SkillThread } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from './db/database.js';
import type { MemoryKind, MemoryOrigin } from './db/memory-schema.js';

const KIB = 1024;
const MIB = KIB * KIB;

export interface MemoryLimits {
  noteBytes: number;
  agentBytes: number;
  agentNotes: number;
  historyBytes: number;
  historyVersions: number;
  syncBytes: number;
}

export const MEMORY_LIMITS: MemoryLimits = { noteBytes: MIB, agentBytes: 24 * MIB, agentNotes: 5000, historyBytes: 24 * MIB, historyVersions: 20_000, syncBytes: 8 * MIB };

export interface MemoryDeps {
  db: () => Database;
  seal: () => Buffer | null;
  now: () => number;
  limits?: Partial<MemoryLimits>;
}

export interface Actor {
  kind: MemoryKind;
  by: string | null;
  agent: string | null;
  origin: MemoryOrigin | null;
  token: string | null;
  thread: SkillThread | null;
}

const rounded = (value: number): string => String(Math.round(value * 10) / 10);

export function sizeWords(bytes: number): string {
  if (bytes >= MIB) return `${rounded(bytes / MIB)} MiB`;
  return bytes >= KIB ? `${rounded(bytes / KIB)} KiB` : `${String(bytes)} bytes`;
}

export const limitsOf = (deps: Pick<MemoryDeps, 'limits'>): MemoryLimits => ({ ...MEMORY_LIMITS, ...deps.limits });

export function sealKey(deps: Pick<MemoryDeps, 'seal'>): Buffer {
  const key = deps.seal();
  if (key === null) throw new ApiError('Agent memory is not set up on this server: METRO_CONNECTORS_KEY is unset.', 503);
  return key;
}

export const noNote = (): ApiError => new ApiError('no such note', 404);
export const noStore = (): ApiError => new ApiError('no such store', 404);
export const notMoved = (): ApiError => new ApiError("This agent's memory is still on its server. It moves to Metro when the server updates.", 409);
export const stale = (): ApiError => new ApiError('This note changed since you read it. Reload it and make your change again.', 409);
