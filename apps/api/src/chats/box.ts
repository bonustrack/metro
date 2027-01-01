import { errMsg, log } from '@metro-labs/core/log';
import type { FetchLike } from '@metro-labs/core/oauth';
import type { AccessClaims } from '../auth/signing-keys.js';
import type { ChatsDeps } from './read.js';

export interface BoxDeps extends ChatsDeps {
  mint: (claims: AccessClaims, now: number) => string;
  fetch: FetchLike;
  localFetch: FetchLike | null;
}

export type BoxAnswer = number | 'no_address' | 'no_answer';

const START_MS = 20_000;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{2,5})?$/i;
const LOCAL_RE = /^localhost:\d{2,5}$/;

function boxBase(host: string, local: boolean): string | null {
  if (!HOST_RE.test(host)) return null;
  if (LOCAL_RE.test(host)) return local ? `http://${host}` : null;
  return `https://${host}`;
}

export async function callBox(deps: BoxDeps, host: string, token: string, path: string, body: Record<string, unknown>, waitMs = START_MS): Promise<BoxAnswer> {
  const base = boxBase(host, deps.localFetch !== null);
  const send = base?.startsWith('http://') === true ? deps.localFetch : deps.fetch;
  if (base === null || send === null) return 'no_address';
  try {
    const res = await send(`${base}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    });
    return res.status;
  } catch (err) {
    log.warn({ err: errMsg(err), path }, 'chats: the agent server could not be reached');
    return 'no_answer';
  }
}
