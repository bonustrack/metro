import { errMsg, log } from '@metro-labs/core/log';
import { chunkCount } from '@metro-labs/core/session-paths';
import type { Database } from '../db/client.js';
import { readChunksUpTo } from '@metro-labs/connectors/db/session-reads';
import { firstTimeIn, lastTimeIn } from '@metro-labs/connectors/session-reading';
import { openChunk } from '@metro-labs/connectors/session-seal';
import { setSessionTimes, untimedSessions } from '../db/agent-sessions.js';

const EVERY_MS = 60_000;
const PER_PASS = 50;

export interface SessionTimesDeps {
  db: () => Database;
  seal: () => Buffer | null;
}

export async function fillSessionTimes(deps: SessionTimesDeps): Promise<number> {
  const key = deps.seal();
  if (key === null) return 0;
  const db = deps.db();
  const rows = await untimedSessions(db, PER_PASS);
  for (const row of rows) {
    const last = chunkCount(row.size) - 1;
    const read = async (seq: number): Promise<Buffer | null> => {
      const chunk = (await readChunksUpTo(db, row.id, seq, seq))[0];
      return chunk === undefined ? null : openChunk(key, row.agent, row.id, seq, chunk.body);
    };
    const head = await read(0);
    const tail = last === 0 ? head : await read(last);
    const startedAt = head === null ? null : firstTimeIn(head);
    await setSessionTimes(db, row.id, startedAt, (tail === null ? null : lastTimeIn(tail)) ?? startedAt ?? row.updatedAt);
  }
  return rows.length;
}

export function startSessionTimes(deps: SessionTimesDeps, everyMs = EVERY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const pass = (): void => {
    fillSessionTimes(deps)
      .then((filled) => {
        if (filled > 0) log.info({ filled }, 'sessions: times read for sessions saved before they were kept');
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'sessions: reading the times of saved sessions failed, trying again later');
      })
      .finally(() => {
        timer = setTimeout(pass, everyMs);
        timer.unref();
      });
  };
  timer = setTimeout(pass, everyMs);
  timer.unref();
  return () => {
    if (timer !== null) clearTimeout(timer);
  };
}
