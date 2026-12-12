import { createReadStream, existsSync, readdirEntries, readdirNames, readRange, statSync } from '../agent-user/agent-fs.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ApiError } from '@metro-labs/http/api-error';
import { entryOf, firstPrompt, parseLines, str, type TranscriptEntry } from '@metro-labs/core/transcript';
import { removeHome } from '../agent-user/home-fs.js';
import { agentUser } from '../agent-user/user.js';
import { agentMemory } from '../agent-memory/agent-memory.js';

export const PROJECT_RE = /^[A-Za-z0-9._-]{1,200}$/;
export const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;
const EDGE_BYTES = 64 * 1024;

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

export function projectDir(project: string, dir: string): string {
  const path = join(dir, 'projects', safeName(project, PROJECT_RE, 'Claude project id'));
  if (!existsSync(path)) throw new ApiError('no such Claude project', 404);
  return path;
}

function readEdge(path: string, fromEnd: boolean): Record<string, unknown>[] {
  const size = statSync(path).size;
  const length = Math.min(EDGE_BYTES, size);
  const text = readRange(path, fromEnd ? size - length : 0, length).toString('utf8');
  const cut = fromEnd && length < size ? text.indexOf('\n') + 1 : 0;
  return parseLines(text.slice(cut));
}

export interface ClaudeProject {
  id: string;
  cwd: string | null;
  sessions: number;
  lastActiveAt: string | null;
  memoryMoved?: true;
}

const SHOWN = (): boolean => false;

const sessionIdOf = (name: string): string => name.slice(0, -'.jsonl'.length);

function sessionFiles(path: string, hidden: (id: string) => boolean): { name: string; mtime: number; size: number }[] {
  return readdirNames(path)
    .filter((name) => name.endsWith('.jsonl') && !hidden(sessionIdOf(name)))
    .map((name) => {
      const s = statSync(join(path, name));
      return { name, mtime: s.mtimeMs, size: s.size };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

function cwdOf(path: string): string | null {
  for (const line of readEdge(path, false)) {
    const cwd = str(line.cwd);
    if (cwd !== null) return cwd;
  }
  return null;
}

export function listClaudeProjects(dir = claudeDir(), hidden: (id: string) => boolean = SHOWN): ClaudeProject[] {
  const root = join(dir, 'projects');
  if (!existsSync(root)) return [];
  return readdirEntries(root)
    .filter((entry) => entry.isDirectory() && PROJECT_RE.test(entry.name))
    .map((entry) => {
      const path = join(root, entry.name);
      const files = sessionFiles(path, hidden);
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

export interface ClaudeSession {
  id: string;
  title: string;
  startedAt: string | null;
  lastAt: string;
  bytes: number;
  gitBranch: string | null;
  version: string | null;
}

export const promptTitle = (text: string): string | null => firstPrompt(parseLines(text));

function sessionOf(path: string, id: string, mtime: number, size: number): ClaudeSession {
  const head = readEdge(path, false);
  const tail = readEdge(path, true);
  const titled = [...tail].reverse().find((l) => l.type === 'ai-title' && str(l.aiTitle) !== null);
  const meta = head.find((l) => l.type === 'user' || l.type === 'assistant') ?? {};
  return {
    id,
    title: (titled === undefined ? null : str(titled.aiTitle)) ?? firstPrompt(head) ?? 'Untitled session',
    startedAt: str(head.find((l) => str(l.timestamp) !== null)?.timestamp),
    lastAt: new Date(mtime).toISOString(),
    bytes: size,
    gitBranch: str(meta.gitBranch),
    version: str(meta.version),
  };
}

export function listClaudeSessions(project: string, dir = claudeDir(), hidden: (id: string) => boolean = SHOWN): ClaudeSession[] {
  const path = projectDir(project, dir);
  return sessionFiles(path, hidden).map((f) => sessionOf(join(path, f.name), sessionIdOf(f.name), f.mtime, f.size));
}

export interface TranscriptPage {
  entries: TranscriptEntry[];
  total: number;
  next: number | null;
}

export async function readTranscript(
  project: string,
  session: string,
  offset: number,
  limit: number,
  dir = claudeDir(),
): Promise<TranscriptPage> {
  const path = join(projectDir(project, dir), `${safeName(session, SESSION_RE, 'session id')}.jsonl`);
  if (!existsSync(path)) throw new ApiError('no such session', 404);
  const entries: TranscriptEntry[] = [];
  let total = 0;
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    const parsed = parseLines(line)[0];
    const entry = parsed === undefined ? null : entryOf(parsed);
    if (entry === null) continue;
    if (total >= offset && entries.length < limit) entries.push(entry);
    total += 1;
  }
  return { entries, total, next: offset + limit < total ? offset + limit : null };
}

export function deleteClaudeSession(project: string, session: string, dir = claudeDir()): void {
  const root = projectDir(project, dir);
  const id = safeName(session, SESSION_RE, 'session id');
  const file = join(root, `${id}.jsonl`);
  if (!existsSync(file)) throw new ApiError('no such session', 404);
  removeHome(file);
  removeHome(join(root, id), true);
}
