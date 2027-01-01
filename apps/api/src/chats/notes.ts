import { NOTES_MAX, notesChangeOf, type NotesChange } from '@metro-labs/core/chat-notes';
import { log } from '@metro-labs/core/log';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import { ApiError } from '@metro-labs/http/api-error';
import { agentNames } from '../db/chat-agents.js';
import { changeNotes, notesOf, type NotesRow } from '../db/chat-notes.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { NO_NAME } from './agent-history.js';
import type { ChatKeys } from './model.js';
import { keysOf, openChat, type Caller, type ChatsDeps } from './read.js';

export const NOTES_PATH = '/api/agents/chats/notes';
const ONE_AGENT = 'Shared notes are for a chat with several agents. This one has only you.';
const SHAPE = 'Give nothing to read the notes, add to put text at their end, or text and the revision you read to replace them.';
const TOO_LONG = `The notes hold ${String(NOTES_MAX)} characters at most. Read them, then write a shorter version.`;

export interface NotesView {
  text: string;
  revision: number;
  agent: string | null;
  at: number | null;
}

const NOTHING: NotesView = { text: '', revision: 0, agent: null, at: null };

const placeOf = (chat: string): string => `${chat}/notes`;

function textIn(keys: ChatKeys, owner: string, { chat, body }: NotesRow): string {
  const text = openSecret(keys.seal, owner, placeOf(chat), body, 'chat');
  if (typeof text !== 'string') throw new Error('the notes of a chat are not text');
  return text;
}

const viewOf = (keys: ChatKeys, owner: string, row: NotesRow | null): NotesView => (row === null ? NOTHING : { text: textIn(keys, owner, row), revision: row.revision, agent: row.agent, at: row.at });

function changed(now: NotesView, change: Exclude<NotesChange, { kind: 'read' }>): string {
  if (change.kind === 'write' && change.revision !== now.revision) throw new ApiError(`The notes changed since you read them: they are at revision ${String(now.revision)}. Read them again, then write.`, 409);
  const text = change.kind === 'write' ? change.text : [now.text, change.text].filter((one) => one !== '').join('\n');
  if (text.length > NOTES_MAX) throw new ApiError(TOO_LONG, 400);
  return text;
}

export async function agentNotes(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  if (chat.agents.length < 2) throw new ApiError(ONE_AGENT, 409);
  const change = notesChangeOf(input);
  if (change === null) throw new ApiError(SHAPE, 400);
  const keys = keysOf(deps);
  if (change.kind === 'read') {
    const { agent, ...notes } = viewOf(keys, chat.owner, await notesOf(db, chat.id));
    return { ...notes, by: agent === null ? null : ((await agentNames(db, chat.owner, [agent])).get(agent) ?? NO_NAME) };
  }
  const { revision } = await changeNotes(db, chat.id, (now) => ({ body: sealSecret(keys.seal, chat.owner, placeOf(chat.id), changed(viewOf(keys, chat.owner, now), change), 'chat'), agent: identity.agent, at: deps.now() }));
  deps.live?.chat(chat.owner, chat.id);
  log.info({ chat: chat.id, agent: identity.agent, revision, kind: change.kind }, 'chats: an agent changed the shared notes');
  return { revision };
}

export async function readNotes(deps: ChatsDeps, caller: Caller, id: string): Promise<NotesView> {
  const { row, keys } = await openChat(deps, caller, id);
  return viewOf(keys, row.owner, caller.guest === true ? null : await notesOf(deps.db(), row.id));
}
