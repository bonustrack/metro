import { lstatSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { MEMORY_FOLDER, OLD_COPY } from '../agent-user/metro-home.js';
import { agentUserExpected } from '../agent-user/user.js';
import { agentsDir } from '../agents/files.js';

type Found = 'absent' | 'folder' | 'other';

export function oldCopyHome(): string {
  const explicit = process.env.METRO_MEMORY_HOME?.trim();
  if (explicit !== undefined && explicit !== '') return explicit;
  return agentUserExpected() ? join(homedir(), MEMORY_FOLDER) : join(dirname(agentsDir()), MEMORY_FOLDER);
}

function found(path: string): Found {
  try {
    return lstatSync(path).isDirectory() ? 'folder' : 'other';
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return 'absent';
    throw err;
  }
}

export function removeOldCopy(home: string): void {
  try {
    const parent = found(home);
    if (parent === 'absent') return;
    const notes = join(home, OLD_COPY);
    const copy = parent === 'folder' ? found(notes) : 'other';
    if (copy === 'absent') return;
    if (copy === 'other') {
      log.warn({ folder: notes }, 'agent-memory: the old memory copy is not a plain folder, so Metro leaves it where it is');
      return;
    }
    rmSync(notes, { recursive: true, force: true });
    log.info({ folder: notes }, "agent-memory: the old memory copy was removed, since every read goes through Metro's memory tool now");
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'agent-memory: the old memory copy could not be removed; Metro tries again at its next start');
  }
}
