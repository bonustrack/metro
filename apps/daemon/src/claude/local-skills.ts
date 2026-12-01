import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { checkSkill, ORG_SKILL_FILE_MAX, RESERVED_SKILL_NAMES, SKILL_MD, SkillCheckError, withSkillName } from '@metro-labs/core/skill-check';
import { SKILL_FILES_MAX, SKILL_SET_SKILLS_MAX, SKILL_TOTAL_MAX, type SkillGeneration } from '@metro-labs/core/skill-source';
import { existsSync, readdirEntries, readRange, statSync } from '../agent-user/agent-fs.js';

const DEPTH_MAX = 7;
const MIB = 1024 * 1024;

export interface LocalFile {
  path: string;
  bytes: Buffer;
  executable: boolean;
}

export interface LocalSkill {
  name: string;
  files: LocalFile[];
}

export interface LocalRefusal {
  name: string;
  reason: string;
}

export const skillsFolder = (claude: string): string => join(claude, 'skills');

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function localFolders(claude: string): string[] {
  const root = skillsFolder(claude);
  if (!existsSync(root)) return [];
  const names = readdirEntries(root).map((entry) => entry.name);
  return names.filter((name) => !name.startsWith('.') && !RESERVED_SKILL_NAMES.includes(name) && isFolder(join(root, name))).sort();
}

function walk(dir: string, prefix: string, depth: number, out: LocalFile[]): void {
  for (const entry of readdirEntries(dir)) {
    const path = join(dir, entry.name);
    const relative = `${prefix}${entry.name}`;
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (depth >= DEPTH_MAX) throw new SkillCheckError(`${relative} is more than ${String(DEPTH_MAX)} folders deep.`);
      walk(path, `${relative}/`, depth + 1, out);
      continue;
    }
    if (!stat.isFile()) throw new SkillCheckError(`${relative} is neither a file nor a folder.`);
    if (stat.size > ORG_SKILL_FILE_MAX) throw new SkillCheckError(`${relative} is larger than ${String(ORG_SKILL_FILE_MAX / MIB)} MiB.`, 413);
    if (out.length >= SKILL_FILES_MAX) throw new SkillCheckError(`A skill holds ${String(SKILL_FILES_MAX)} files at most.`, 413);
    if (out.reduce((sum, file) => sum + file.bytes.byteLength, stat.size) > SKILL_TOTAL_MAX) throw new SkillCheckError(`A skill holds ${String(SKILL_TOTAL_MAX / MIB)} MiB at most.`, 413);
    out.push({ path: relative, bytes: readRange(path, 0, stat.size), executable: (stat.mode & 0o111) !== 0 });
  }
}

export function readLocalSkill(claude: string, name: string): LocalSkill | null {
  const folder = join(skillsFolder(claude), name);
  if (!isFolder(folder)) return null;
  const files: LocalFile[] = [];
  walk(folder, '', 0, files);
  return { name, files };
}

function checked(claude: string, name: string): LocalSkill | LocalRefusal {
  try {
    const skill = readLocalSkill(claude, name);
    if (skill === null) return { name, reason: 'The folder is gone.' };
    const manifest = skill.files.find((file) => file.path === SKILL_MD)?.bytes ?? new Uint8Array();
    checkSkill(name, skill.files.map((file) => ({ path: file.path, size: file.bytes.byteLength })), manifest);
    return skill;
  } catch (err) {
    return { name, reason: err instanceof SkillCheckError ? err.message : 'Metro could not read this skill folder.' };
  }
}

export function localSkills(claude: string): { skills: LocalSkill[]; refused: LocalRefusal[] } {
  const skills: LocalSkill[] = [];
  const refused: LocalRefusal[] = [];
  let bytes = 0;
  for (const name of localFolders(claude)) {
    const found = checked(claude, name);
    if ('reason' in found) {
      refused.push(found);
      continue;
    }
    const size = found.files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
    if (skills.length >= SKILL_SET_SKILLS_MAX) refused.push({ name, reason: `This agent would have more than ${String(SKILL_SET_SKILLS_MAX)} skills.` });
    else if (bytes + size > SKILL_TOTAL_MAX) refused.push({ name, reason: `This agent would hold more than ${String(SKILL_TOTAL_MAX / MIB)} MiB of skills.` });
    else {
      skills.push(found);
      bytes += size;
    }
  }
  return { skills, refused };
}

export function matchesSet(local: LocalSkill, as: string, set: SkillGeneration): boolean {
  const key = (path: string, hash: string, executable: boolean): string => `${path}\n${hash}\n${String(executable)}`;
  const wanted = set.files.filter((file) => file.path.startsWith(`${as}/`)).map((file) => key(file.path.slice(as.length + 1), file.sha256, file.executable === true));
  const held = local.files.map((file) => {
    const bytes = file.path === SKILL_MD && as !== local.name ? Buffer.from(withSkillName(file.bytes.toString('utf8'), as), 'utf8') : file.bytes;
    return key(file.path, sha256(bytes), file.executable);
  });
  return JSON.stringify(wanted.sort()) === JSON.stringify(held.sort());
}
