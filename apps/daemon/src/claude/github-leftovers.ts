import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { agentsDir } from '../agents/files.js';
import { leftoverNames, removeLeftoverFile } from '../boot/leftover-files.js';
import { existsSync } from '../agent-user/agent-fs.js';
import { removeHome } from '../agent-user/home-fs.js';
import { agentUserMissing } from '../agent-user/user.js';
import { claudeDir } from './files.js';

const LEFTOVER_RE = /^github-skills\.json(?:\.tmp-[0-9]+)?$/;

export function githubSkillsDir(): string | null {
  return agentUserMissing() ? null : join(claudeDir(), 'metro-github');
}

function removeFolder(dir: string | null): number {
  if (dir === null || !existsSync(dir)) return 0;
  try {
    removeHome(dir, true);
    return 1;
  } catch (err) {
    log.warn({ err: errMsg(err), dir }, 'github-skills: could not remove the folder of the old GitHub skill source');
    return 0;
  }
}

export function removeGitHubSkillsLeftovers(dir = agentsDir(), folder?: string | null): number {
  try {
    const names = leftoverNames(dir, (name) => LEFTOVER_RE.test(name), 'github-skills: could not list the files of the old GitHub skill source');
    const removed = names.filter((name) => removeLeftoverFile(join(dir, name), 'github-skills: left a file of the old GitHub skill source alone, it is not a regular file', 'github-skills: could not remove a file of the old GitHub skill source')).length + removeFolder(folder === undefined ? githubSkillsDir() : folder);
    log.info({ removed }, 'github-skills: removed the files of the old GitHub skill source of this box');
    return removed;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'github-skills: could not remove the files of the old GitHub skill source of this box');
    return 0;
  }
}
