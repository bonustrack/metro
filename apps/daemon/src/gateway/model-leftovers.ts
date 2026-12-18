import { homedir } from 'node:os';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { agentsDir } from '../agents/files.js';
import { leftoverNames, removeLeftoverFile } from '../boot/leftover-files.js';
import { existsSync } from '../agent-user/agent-fs.js';
import { removeHome } from '../agent-user/home-fs.js';
import { agentUser, agentUserExpected } from '../agent-user/user.js';

const LEFTOVER_RE = /^(?:chatgpt-host|model)\.json(?:\.tmp-[0-9]+)?$/;

export function claudeLoginsDir(): string | null {
  const user = agentUser();
  if (user === null && agentUserExpected()) return null;
  return join(user?.home ?? homedir(), '.metro', 'claude-logins');
}

function removeClaudeLogins(dir: string | null): number {
  if (dir === null || !existsSync(dir)) return 0;
  try {
    removeHome(dir, true);
    return 1;
  } catch (err) {
    log.warn({ err: errMsg(err), dir }, 'org-models: could not remove the folder of the old Claude logins');
    return 0;
  }
}

export function removeModelLeftovers(dir = agentsDir(), logins: string | null = claudeLoginsDir()): number {
  try {
    const names = leftoverNames(dir, (name) => LEFTOVER_RE.test(name), 'org-models: could not list the old model files');
    const removed = names.filter((name) => removeLeftoverFile(join(dir, name), 'org-models: left an old model file alone, it is not a regular file', 'org-models: could not remove an old model file')).length + removeClaudeLogins(logins);
    log.info({ removed }, 'org-models: removed the files of the old model setup');
    return removed;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'org-models: could not remove the files of the old model setup');
    return 0;
  }
}
