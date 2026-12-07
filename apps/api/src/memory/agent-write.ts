import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import type { Actor, MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import { checkedPath, currentBytes, deleteNote, liveNoteAt, moveNote, putNote, saveText, writing, type Writing } from '@metro-labs/connectors/memory-save';
import { revisionField, textField } from './model.js';
import { syncedNote, type SyncNote } from './sync.js';

export type AgentAction = 'write' | 'edit' | 'delete' | 'move';

const fieldOf = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const optionalRevision = (value: unknown): number | null => (value === undefined || value === null ? null : revisionField(value));

const fromBox = (agent: string, kind: 'agent' | 'routine'): Actor => ({ kind, by: null, agent, origin: 'box', token: null, thread: null });

function actorOf(agent: string, body: unknown): Actor {
  const kind = fieldOf(body, 'kind');
  if (kind === undefined || kind === null || kind === 'agent') return fromBox(agent, 'agent');
  if (kind === 'routine') return fromBox(agent, 'routine');
  throw new ApiError('kind must be agent or routine.', 400);
}

export function replaced(text: string, old: string, next: string, all: boolean): string {
  if (old === '') throw new ApiError('old must not be empty.', 400);
  const count = text.split(old).length - 1;
  if (count === 0) throw new ApiError('The text to replace is not in the note. Read the note again and copy the text exactly.', 409);
  if (count > 1 && !all) throw new ApiError(`The text to replace is in the note ${String(count)} times. Give more of the text around it, or set all to replace every one.`, 409);
  return all ? text.split(old).join(next) : text.replace(old, () => next);
}

async function write(w: Writing, body: unknown): Promise<string> {
  const path = checkedPath(fieldOf(body, 'path'));
  const bytes = Buffer.from(textField(fieldOf(body, 'text')), 'utf8');
  const revision = optionalRevision(fieldOf(body, 'revision'));
  return putNote(w, path, bytes, revision === null ? 'new' : { revision });
}

async function edit(w: Writing, body: unknown): Promise<string> {
  const note = await liveNoteAt(w, checkedPath(fieldOf(body, 'path')));
  const old = textField(fieldOf(body, 'old'), 'old');
  const next = textField(fieldOf(body, 'new'), 'new');
  const text = replaced((await currentBytes(w, note)).toString('utf8'), old, next, fieldOf(body, 'all') === true);
  return saveText(w, note, note.path, Buffer.from(text, 'utf8'));
}

async function remove(w: Writing, body: unknown): Promise<string> {
  const note = await liveNoteAt(w, checkedPath(fieldOf(body, 'path')));
  return deleteNote(w, note, optionalRevision(fieldOf(body, 'revision')));
}

async function move(w: Writing, body: unknown): Promise<string> {
  const note = await liveNoteAt(w, checkedPath(fieldOf(body, 'path')));
  return moveNote(w, note, checkedPath(fieldOf(body, 'to')), optionalRevision(fieldOf(body, 'revision')));
}

const ACTIONS: Record<AgentAction, (w: Writing, body: unknown) => Promise<string>> = { write, edit, delete: remove, move };

export async function agentWrite(deps: MemoryDeps, owner: string, agent: string, action: AgentAction, body: unknown): Promise<{ note: SyncNote }> {
  const note = await writing(deps, owner, agentSpace(agent), actorOf(agent, body), async (w) => syncedNote({ db: w.tx, keys: w.keys, owner, agent }, await ACTIONS[action](w, body)));
  return { note };
}
