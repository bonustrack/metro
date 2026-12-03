import type { ChatProcess } from './process.js';

const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const OWNERS_MAX = 20;

export type NoteAsked = (toolUse: string, users: string[]) => void;

export function noteAsked(proc: ChatProcess, value: Record<string, unknown>, note: NoteAsked | undefined): void {
  if (note === undefined || typeof value.id !== 'string' || !TOOL_USE_RE.test(value.id)) return;
  const owners: unknown[] = Array.isArray(value.of) ? value.of.slice(0, OWNERS_MAX) : [];
  const users = owners.flatMap((id) => {
    const user = typeof id === 'string' ? proc.authors.get(id) : undefined;
    return user === undefined ? [] : [user];
  });
  note(value.id, [...new Set(users)]);
}
