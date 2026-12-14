import { existsSync, readdirEntries, readdirNames, readRange, statSync } from '../agent-user/agent-fs.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '@metro-labs/http/api-error';
import { parseLines, str } from '@metro-labs/core/transcript';
import { agentUser } from '../agent-user/user.js';
import { agentMemory } from '../agent-memory/agent-memory.js';

export const PROJECT_RE = /^[A-Za-z0-9._-]{1,200}$/;
export const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;
const HEAD_BYTES = 64 * 1024;

export function claudeDir(): string {
  const explicit = process.env.METRO_CLAUDE_DIR?.trim();
  if (explicit !== undefined && explicit !== '') return explicit;
  const cfg = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (cfg !== undefined && cfg !== '') return cfg;
  const user = agentUser();
  return join(user === null ? homedir() : user.home, '.claude');
}

export function safeName(value: string, re: RegExp, what: string): string {
  if (!re.test(value) || value === '.' || value === '..')
    throw new ApiError(`that is not a ${what}`, 400);
  return value;
}

function readHead(path: string): Record<string, unknown>[] {
  return parseLines(readRange(path, 0, Math.min(HEAD_BYTES, statSync(path).size)).toString('utf8'));
}

export interface ClaudeProject {
  id: string;
  cwd: string | null;
  sessions: number;
  lastActiveAt: string | null;
  memoryMoved?: true;
}

function sessionFiles(path: string): { name: string; mtime: number; size: number }[] {
  return readdirNames(path)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => {
      const s = statSync(join(path, name));
      return { name, mtime: s.mtimeMs, size: s.size };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

function cwdOf(path: string): string | null {
  for (const line of readHead(path)) {
    const cwd = str(line.cwd);
    if (cwd !== null) return cwd;
  }
  return null;
}

export function listClaudeProjects(dir = claudeDir()): ClaudeProject[] {
  const root = join(dir, 'projects');
  if (!existsSync(root)) return [];
  return readdirEntries(root)
    .filter((entry) => entry.isDirectory() && PROJECT_RE.test(entry.name))
    .map((entry) => {
      const path = join(root, entry.name);
      const files = sessionFiles(path);
      const newest = files[0];
      return {
        id: entry.name,
        cwd: newest === undefined ? null : cwdOf(join(path, newest.name)),
        sessions: files.length,
        lastActiveAt: newest === undefined ? null : new Date(newest.mtime).toISOString(),
        ...(agentMemory()?.project() === entry.name ? { memoryMoved: true as const } : {}),
      };
    })
    .sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
}

export const memoryProject = (): string | null => agentMemory()?.homeProject() ?? null;
