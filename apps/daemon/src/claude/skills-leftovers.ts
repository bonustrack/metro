import { lstatSync, readdirSync, rmdirSync, rmSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { agentsDir } from '../agents/files.js';
import { readdirEntries } from '../agent-user/agent-fs.js';
import { removeHome } from '../agent-user/home-fs.js';
import { agentUserExpected, agentUserMissing } from '../agent-user/user.js';
import { claudeDir } from './files.js';

const WRITTEN = /^(?:org-skills|skills-imported)\.json(?:\.tmp-[0-9]+)?$/;
const RELEASES = 'releases';
const AGENT_ROOT = 'metro-skills';

const codeOf = (err: unknown): unknown => (err instanceof Error && 'code' in err ? err.code : undefined);

const quietCode = (err: unknown): boolean => codeOf(err) === 'ENOENT';

function warn(err: unknown, path: string, what: string): void {
  if (!quietCode(err)) log.warn({ err: errMsg(err), path }, `skills: could not remove ${what} of the old skill delivery`);
}

export function oldSkillsHome(): string {
  const explicit = process.env.METRO_SKILLS_DIR?.trim();
  if (explicit !== undefined && explicit !== '') return explicit;
  return agentUserExpected() ? join(homedir(), 'skills') : join(dirname(agentsDir()), 'skills');
}

export function oldAgentSkillsRoot(): string | null {
  return agentUserMissing() ? null : join(claudeDir(), AGENT_ROOT);
}

function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => WRITTEN.test(name));
  } catch (err) {
    warn(err, dir, 'the files');
    return [];
  }
}

function removeFile(path: string): boolean {
  try {
    if (!lstatSync(path).isFile()) {
      log.warn({ path }, 'skills: left a file of the old skill delivery alone, it is not a regular file');
      return false;
    }
    unlinkSync(path);
    return true;
  } catch (err) {
    warn(err, path, 'a file');
    return false;
  }
}

function realFolder(path: string): boolean {
  if (lstatSync(path).isDirectory()) return true;
  log.warn({ path }, 'skills: left a folder of the old skill delivery alone, it is not a real folder');
  return false;
}

function removeReleases(home: string): string[] {
  const releases = join(home, RELEASES);
  try {
    if (!realFolder(home) || !realFolder(releases)) return [];
    rmSync(releases, { recursive: true, force: true });
  } catch (err) {
    warn(err, releases, 'the releases');
    return [];
  }
  try {
    rmdirSync(home);
  } catch (err) {
    if (codeOf(err) !== 'ENOTEMPTY' && codeOf(err) !== 'EEXIST') warn(err, home, 'the folder');
  }
  return [releases];
}

function removeAgentRoot(root: string | null): string[] {
  if (root === null) return [];
  try {
    const entry = readdirEntries(dirname(root)).find((one) => one.name === AGENT_ROOT);
    if (entry === undefined) return [];
    if (!entry.isDirectory()) {
      log.warn({ path: root }, 'skills: left a folder of the old skill delivery alone, it is not a real folder');
      return [];
    }
    removeHome(root, true);
    return [root];
  } catch (err) {
    warn(err, root, 'the agent folder');
    return [];
  }
}

export function removeSkillsLeftovers(dir = agentsDir(), home = oldSkillsHome(), root = oldAgentSkillsRoot()): string[] {
  try {
    const files = namesIn(dir).filter((name) => removeFile(join(dir, name)));
    const removed = [...files, ...removeReleases(home), ...removeAgentRoot(root)];
    log.info({ removed }, 'skills: removed what the old skill delivery left on this box');
    return removed;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'skills: could not remove what the old skill delivery left on this box');
    return [];
  }
}
