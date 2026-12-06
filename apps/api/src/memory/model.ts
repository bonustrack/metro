import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import { noNote } from '@metro-labs/connectors/memory-model';

export interface Caller {
  session: Session;
  owner: string;
}

export function admin(caller: Caller): void {
  if (caller.session.role !== 'admin') throw new ApiError("Only an admin of the organization can change an agent's memory.", 403);
}

export const noAgent = (): ApiError => new ApiError('no such agent', 404);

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
