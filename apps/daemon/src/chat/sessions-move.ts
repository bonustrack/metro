import { lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { sessionIdOf } from '@metro-labs/core/session-paths';
import type { ChatSessions } from './sessions.js';

export const OLD_FILE = 'chat-sessions.json';
const PACE_MS = 2_000;
const KEPT = 'chat: the old chat sessions file stays, and Metro tries again at its next start';

const codeOf = (err: unknown): unknown => (err instanceof Error && 'code' in err ? err.code : undefined);

const paced = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, PACE_MS).unref();
  });

function regularFile(path: string): boolean {
  try {
    if (lstatSync(path).isFile()) return true;
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return false;
    throw err;
  }
  throw new Error('it is not a regular file');
}

function oldEntries(path: string): Map<string, string> | null {
  if (!regularFile(path)) return null;
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.sessions)) throw new Error('it is not a chat sessions file');
  const entries = new Map<string, string>();
  for (const [chat, value] of Object.entries(raw.sessions)) {
    const session = sessionIdOf(value);
    if (parseId(chat) !== null && session !== null) entries.set(chat, session);
  }
  return entries;
}

function readOld(path: string): Map<string, string> | null {
  try {
    return oldEntries(path);
  } catch (err) {
    log.warn({ err: errMsg(err) }, `${KEPT}: it cannot be read`);
    return null;
  }
}

function removeOld(path: string): boolean {
  try {
    if (regularFile(path)) unlinkSync(path);
    return true;
  } catch (err) {
    log.warn({ err: errMsg(err) }, `${KEPT}: it could not be removed`);
    return false;
  }
}

export async function moveOldChatSessions(dir: string, sessions: ChatSessions, pause: () => Promise<void> = paced): Promise<boolean> {
  const path = join(dir, OLD_FILE);
  const entries = readOld(path);
  if (entries === null) return false;
  sessions.carry(entries);
  const counts = await sessions.confirmCarried(pause);
  if (counts.failed > 0) {
    log.warn({ ...counts }, `${KEPT}: Metro could not confirm every chat session it names`);
    return false;
  }
  if (!removeOld(path)) return false;
  sessions.dropCarried();
  log.info({ ...counts }, 'chat: every chat session of the old chat sessions file is in Metro, so the file was removed');
  return true;
}
