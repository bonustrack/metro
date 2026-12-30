import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveLockedBy, serveStateDir } from './control.js';

const RESTART_REQUEST_FILE = 'restart-when-quiet';
const TAKEN_WAIT_MS = 10_000;
const LOOK_MS = 100;

export async function restartWhenQuiet(version: string, waitMs = TAKEN_WAIT_MS): Promise<number> {
  if (serveLockedBy() === null) {
    process.stderr.write('no metro daemon is running on this machine, so there is nothing to restart\n');
    return 0;
  }
  const file = join(serveStateDir(), RESTART_REQUEST_FILE);
  writeFileSync(file, version, { mode: 0o600 });
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (!existsSync(file)) {
      process.stderr.write(`The running metro restarts on ${version} by itself once nothing runs in its chats, 6 hours at most, unless it already runs it\n`);
      return 0;
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  rmSync(file, { force: true });
  process.stderr.write('The running metro is too old to wait for its chats, or does not answer. Restart it yourself once its chats are quiet\n');
  return 1;
}
