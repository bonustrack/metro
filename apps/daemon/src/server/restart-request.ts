import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { restartWhenIdle, type UpdateApiDeps } from './update.js';

const RESTART_REQUEST_FILE = 'restart-when-quiet';
const LOOK_MS = 2_000;

function taken(file: string): string | null {
  try {
    const version = readFileSync(file, 'utf8').trim();
    rmSync(file);
    return version;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn({ err: errMsg(err) }, 'update: could not take the restart metro update asked for');
    return null;
  }
}

export function watchRestartRequest(dir: string, deps: UpdateApiDeps, lookMs = LOOK_MS): () => void {
  const file = join(dir, RESTART_REQUEST_FILE);
  const timer = setInterval(() => {
    const version = taken(file);
    if (version === null) return;
    if (version === METRO_VERSION) {
      log.info({ version }, 'update: metro already runs the version metro update installed, so it does not restart');
      return;
    }
    log.info({ from: METRO_VERSION, to: version }, 'update: metro update asked for a restart; metro restarts once nothing runs in its chats');
    restartWhenIdle(deps);
  }, lookMs);
  timer.unref();
  return () => { clearInterval(timer); };
}
