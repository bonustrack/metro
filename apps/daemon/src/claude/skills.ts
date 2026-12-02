import { existsSync, readdirNames, readFileSync, statSync } from '../agent-user/agent-fs.js';
import { join } from 'node:path';
import { claudeDir } from './files.js';

const SKILL_MAX = 256 * 1024;
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'SKILL.md';
const SUMMARY_MAX = 300;

export interface ClaudeSkill {
  id: string;
  name: string;
  title: string;
  description: string;
  path: string;
  editable: boolean;
  updatedAt: string | null;
}

const frontmatterField = (text: string, field: string): string => {
  const head = text.startsWith('---') ? text.slice(3, text.indexOf('\n---', 3)) : '';
  for (const line of head.split('\n')) {
    const at = line.indexOf(':');
    if (at > 0 && line.slice(0, at).trim() === field) return line.slice(at + 1).trim().replace(/^["']|["']$/g, '').slice(0, SUMMARY_MAX);
  }
  return '';
};

function entryOf(name: string, path: string): ClaudeSkill {
  const stat = statSync(path);
  const editable = stat.size <= SKILL_MAX;
  const text = editable ? readFileSync(path, 'utf8') : '';
  return {
    id: `user:${name}`,
    name,
    title: frontmatterField(text, 'name') || name,
    description: frontmatterField(text, 'description'),
    path,
    editable,
    updatedAt: stat.mtime.toISOString(),
  };
}

const userSkillsRoot = (dir: string): string => join(dir, 'skills');

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function listClaudeSkills(dir = claudeDir()): ClaudeSkill[] {
  const root = userSkillsRoot(dir);
  if (!existsSync(root)) return [];
  const out: ClaudeSkill[] = [];
  for (const name of readdirNames(root)) {
    if (!SKILL_NAME_RE.test(name) || !isFolder(join(root, name))) continue;
    const path = join(root, name, FILE);
    if (existsSync(path)) out.push(entryOf(name, path));
  }
  return out.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.name.localeCompare(b.name));
}
