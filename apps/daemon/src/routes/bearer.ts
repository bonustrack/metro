import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@metro-labs/http/api-error';
import { setBearerSessions, type ApiSession } from '@metro-labs/http/api-http';
import { bearerSession, mayReachAgent, metroKeys, type KeySource, type KeyStore } from '@metro-labs/http/user-token';
import { errMsg, log } from '@metro-labs/core/log';
import { ensureSecureDir, writeSecure } from '@metro-labs/core/secure-fs';
import { removeLeftoverFile } from '../boot/leftover-files.js';

const OLD_WORKOS_KEYS_FILE = '.jwks';
const METRO_KEYS_FILE = '.jwks-metro';

function jwksStore(dir: string, file: string): KeyStore {
  const path = join(dir, file);
  return {
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    write: (text) => {
      ensureSecureDir(dir);
      writeSecure(path, text);
    },
  };
}

export function removeOldKeyCache(dir: string): boolean {
  const path = join(dir, OLD_WORKOS_KEYS_FILE);
  const removed = removeLeftoverFile(path, 'bearer: left the old sign-in key cache alone, it is not a regular file', 'bearer: could not remove the old WorkOS sign-in key cache');
  if (removed) log.info({ path }, 'bearer: removed the old WorkOS sign-in key cache');
  return removed;
}

const RUN_ROUTES: ReadonlySet<string> = new Set(['/api/chat/turns', '/api/chat/live/stop']);

const takesRuns = (req: Parameters<typeof bearerSession>[0]): boolean => req.method === 'POST' && RUN_ROUTES.has((req.url ?? '').split('?')[0] ?? '');

export function bearerSessionsFor(owner: () => string | null, keys: KeySource, server: () => string | null = () => null): (req: Parameters<typeof bearerSession>[0]) => Promise<ApiSession | null> {
  return async (req) => {
    const session = await bearerSession(req, keys, takesRuns(req));
    if (session === null) return null;
    const held = owner();
    if (held === null || session.organization === null || session.organization !== held)
      throw new ApiError('this machine belongs to another organization', 403);
    if (!mayReachAgent(session, server())) throw new ApiError('You do not have access to this agent. An admin of the organization can give it to you.', 403);
    return { subject: held, userId: session.userId, sessionId: session.sessionId, role: session.role === 'admin' ? 'admin' : 'member' };
  };
}

export function boxSigningKeys(dir: string, env: NodeJS.ProcessEnv = process.env): KeySource {
  const metro = metroKeys(env, jwksStore(dir, METRO_KEYS_FILE));
  metro.refresh().catch((err: unknown) => {
    log.info({ err: errMsg(err) }, 'bearer: the Metro sign-in keys were not fetched at boot, the cached set is kept');
  });
  return metro;
}

export function installBearerSessions(dir: string, owner: () => string | null, env: NodeJS.ProcessEnv = process.env, server: () => string | null = () => null): KeySource {
  removeOldKeyCache(dir);
  const keys = boxSigningKeys(dir, env);
  setBearerSessions(bearerSessionsFor(owner, keys, server));
  return keys;
}
