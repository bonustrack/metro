import type { ChatAnswers, ChatDecision, ChatQuestion } from '@metro-labs/core/chat-question';
import { approvalId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import { CHAT_ASKERS_MAX } from '@metro-labs/http/mcp-server-protocol';
import type { ChatProcess } from './process.js';

const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const OWNERS_MAX = 20;
const ASKS_MAX = 500;

export const NOT_ASKER = 'Only the person this approval works for can answer it.';

export type NoteAsked = (toolUse: string, users: string[]) => void;

function peopleOf(proc: ChatProcess, of: unknown): string[] {
  const owners: unknown[] = Array.isArray(of) ? of : [];
  const users = owners.map((id) => (typeof id === 'string' ? proc.authors.get(id) : undefined));
  const known = users.filter((user): user is string => user !== undefined);
  return owners.length <= OWNERS_MAX && known.length === owners.length ? [...new Set(known)] : [];
}

function noteAsk(proc: ChatProcess, id: unknown, of: unknown): void {
  if (typeof id !== 'string' || !APPROVAL_ID_RE.test(id)) return;
  proc.asks.delete(id);
  proc.asks.set(id, peopleOf(proc, of).filter((user) => !proc.outsiders.has(user)));
  while (proc.asks.size > ASKS_MAX) proc.asks.delete(proc.asks.keys().next().value ?? id);
}

export function noteAsked(proc: ChatProcess, value: Record<string, unknown>, note: NoteAsked | undefined): void {
  if (value.t === 'ask') {
    noteAsk(proc, value.id, value.of);
    return;
  }
  if (note === undefined || typeof value.id !== 'string' || !TOOL_USE_RE.test(value.id)) return;
  const people = peopleOf(proc, value.of);
  note(value.id, people.length === 1 ? people : []);
}

export function videoTurnOf(proc: ChatProcess | undefined) {
  return proc?.current === undefined || proc.ephemeral ? null : { chat: proc.chat, after: proc.current.kind === 'run' ? proc.current.after : proc.current.id, users: turnAsker(proc) };
}

export async function pollIn(proc: ChatProcess | undefined, questions: ChatQuestion[], now: () => number, changed: (chat: string) => void): Promise<ChatAnswers | null> {
  const turn = proc?.current;
  if (!proc || !turn || proc.runtime === 'claude' || turnAsker(proc).length !== 1) return null;
  const id = approvalId();
  noteAsk(proc, id, turn.answers);
  const asked = turn.poll(id, questions, now);
  changed(proc.chat);
  return asked.finally(() => { changed(proc.chat); });
}

function mayAnswer(proc: ChatProcess, approval: string, user: string): boolean {
  const askers = proc.asks.get(approval) ?? [];
  return askers.length === 0 || askers.includes(user);
}

export function answerIn(proc: ChatProcess | undefined, approval: string, decision: ChatDecision, user: string): boolean {
  if (proc === undefined || !proc.open) return false;
  if (!mayAnswer(proc, approval, user)) throw new ApiError(NOT_ASKER, 403);
  if (proc.runtime !== 'claude') return proc.asks.get(approval)?.includes(user) === true && (proc.current?.answerPoll(approval, decision) ?? false);
  proc.send({ t: 'answer', id: approval, ...decision });
  return true;
}

export function workingFor(proc: ChatProcess | undefined): string[] {
  if (proc === undefined) return [];
  const messages = [proc.lastAsked, ...[...proc.turns.values(), ...proc.revisable.values()].flatMap((turn) => turn.answers)];
  const users = messages.map((id) => proc.authors.get(id)).filter((user): user is string => user !== undefined);
  const distinct = [...new Set(users)];
  return users.length === messages.length && distinct.length <= CHAT_ASKERS_MAX ? distinct : [];
}

export function turnAsker(proc: ChatProcess | undefined): string[] {
  const turn = proc?.current;
  if (proc === undefined || turn === undefined) return [];
  const users = new Set(turn.answers.map((id) => proc.authors.get(id)));
  const [user] = users;
  return users.size === 1 && user !== undefined && !proc.outsiders.has(user) ? [user] : [];
}
