import { errMsg, log } from '@metro-labs/core/log';
import { causesOf } from '@metro-labs/http/api-http';

export const CONNECT_SECONDS = 20;
const WAITS_MS = [5_000, 15_000, 30_000];
const CAUSES_MAX = 8;
const CONNECT_CODES: ReadonlySet<string> = new Set(['CONNECT_TIMEOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED']);

export function cannotConnect(err: unknown): boolean {
  let at: unknown = err;
  for (let depth = 0; at instanceof Error && depth < CAUSES_MAX; depth += 1) {
    const code: unknown = Reflect.get(at, 'code');
    if (typeof code === 'string' && CONNECT_CODES.has(code)) return true;
    at = at.cause;
  }
  return false;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function withConnectRetries(run: () => Promise<void>, wait: (ms: number) => Promise<void> = pause): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run();
      return;
    } catch (err) {
      const delay = WAITS_MS[attempt - 1];
      if (delay === undefined || !cannotConnect(err)) throw err;
      log.warn({ attempt, waitMs: delay, err: errMsg(err), ...causesOf(err) }, 'db: the database could not be reached, trying the migrations again');
      await wait(delay);
    }
  }
}
