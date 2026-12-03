import type { ChatProcess } from './process.js';

const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const OWNERS_MAX = 20;

export type NoteAsked = (toolUse: string, users: string[]) => void;

function personOf(proc: ChatProcess, of: unknown): string[] {
  const owners: unknown[] = Array.isArray(of) ? of : [];
  const users = owners.map((id) => (typeof id === 'string' ? proc.authors.get(id) : undefined));
  const known = users.filter((user): user is string => user !== undefined);
  const people = [...new Set(known)];
  return owners.length <= OWNERS_MAX && known.length === owners.length && people.length === 1 ? people : [];
}

export function noteAsked(proc: ChatProcess, value: Record<string, unknown>, note: NoteAsked | undefined): void {
  if (note === undefined || typeof value.id !== 'string' || !TOOL_USE_RE.test(value.id)) return;
  note(value.id, personOf(proc, value.of));
}
