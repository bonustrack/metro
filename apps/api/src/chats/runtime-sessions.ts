import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { chatSessionIdOf, runtimeSessionsAfter, runtimeSessionsOf, sessionRuntimeOf, type RuntimeSession, type RuntimeSessions, type SessionLeft } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';
import { firstAskedAfter, lastChatSession, type StoredChatSessions } from '../db/agent-sessions.js';
import type { ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';

const BAD_LEFT = 'left must be {session, before}: the session the chat leaves and the id of the first message it did not see';

function storedMap(text: string | null): RuntimeSessions {
  if (text === null) return {};
  try {
    return runtimeSessionsOf(JSON.parse(text));
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: a stored list of chat sessions could not be read, so it counts as empty');
    return {};
  }
}

export function leftOf(raw: unknown): SessionLeft | null {
  if (raw === undefined || raw === null) return null;
  const session = isRecord(raw) ? chatSessionIdOf(raw.session) : null;
  const before = isRecord(raw) ? parseId(raw.before) : null;
  if (session === null || before === null) throw new ApiError(BAD_LEFT, 400);
  return { session, before };
}

export const sessionsAfter = (stored: StoredChatSessions, session: string | null, left: SessionLeft | null): string | null =>
  session === null ? null : JSON.stringify(runtimeSessionsAfter(storedMap(stored.sessions), stored.session, session, left));

async function claudeBefore(db: Database, chat: ChatRow, agent: string): Promise<RuntimeSession | null> {
  const last = await lastChatSession(db, agent, chat.id);
  const session = last === null ? null : chatSessionIdOf(last.session);
  if (last === null || session === null || sessionRuntimeOf(session) !== 'claude') return null;
  const from = await firstAskedAfter(db, chat.id, last.lastAt);
  return from === null ? null : { session, from };
}

export async function sessionsOfChat(db: Database, chat: ChatRow, agent: string, stored: StoredChatSessions): Promise<RuntimeSessions> {
  const current = chatSessionIdOf(stored.session);
  if (current === null) return {};
  const sessions = { ...storedMap(stored.sessions), [sessionRuntimeOf(current)]: { session: current, from: null } };
  if (sessions.claude !== undefined) return sessions;
  const claude = await claudeBefore(db, chat, agent);
  return claude === null ? sessions : { ...sessions, claude };
}
