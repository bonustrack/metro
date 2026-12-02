import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import type { Database } from '../db/client.js';
import type { MemoryKind } from '../db/memory.js';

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

export interface Caller {
  session: Session;
  owner: string;
}

export interface Actor {
  kind: MemoryKind;
  by: string | null;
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

export function admin(caller: Caller): void {
  if (caller.session.role !== 'admin') throw new ApiError("Only an admin of the organization can change an agent's memory.", 403);
}

export const noNote = (): ApiError => new ApiError('no such note', 404);
export const noAgent = (): ApiError => new ApiError('no such agent', 404);
export const notMoved = (): ApiError => new ApiError("This agent's memory is still on its server. It moves to Metro when the server updates.", 409);
export const stale = (): ApiError => new ApiError('This note changed since you read it. Reload it and make your change again.', 409);

export function noteId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noNote();
  return id;
}

export function agentId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noAgent();
  return id;
}

export function revisionField(value: unknown, what = 'revision'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new ApiError(`${what} must be a revision number.`, 400);
  return value;
}

export function textField(value: unknown, what = 'text'): string {
  if (typeof value !== 'string') throw new ApiError(`${what} must be text.`, 400);
  return value;
}
