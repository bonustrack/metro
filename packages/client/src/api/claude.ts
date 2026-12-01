import { isClaudeToken } from '@metro-labs/core/claude-token';
import { filled, isRecord, str } from '../read.js';
import { daemonBase } from '../auth/daemon.js';
import { call, callRaw, HttpError } from './client.js';
import { githubSkillSource, type GitHubSkillSource } from './skill-source.js';
import { githubSkillOrigin, type GitHubSkillOrigin } from './github-skill.js';
import { toBoxSkillSync, type BoxSkillSync } from './box-skills.js';

export interface ClaudeProject {
  id: string;
  cwd: string | null;
  sessions: number;
  lastActiveAt: string | null;
}

export interface ClaudeSession {
  id: string;
  title: string;
  lastAt: string | null;
  bytes: number;
}

export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; name: string; input: string }
  | { kind: 'tool_result'; text: string; isError: boolean }
  | { kind: 'thinking' }
  | { kind: 'image' };

export interface TranscriptEntry {
  uuid: string;
  at: string | null;
  role: 'user' | 'assistant';
  blocks: Block[];
}

export interface TranscriptPage {
  entries: TranscriptEntry[];
  total: number;
  next: number | null;
}

export interface MemoryFile {
  name: string;
  modifiedAt: string;
}

export interface MemoryListing {
  files: MemoryFile[];
  index: string | null;
}

const base = (): string => `${daemonBase()}/api/claude`;
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const unexpected = (): Error => new Error('Metro returned an unexpected response.');

function toProject(v: unknown): ClaudeProject | null {
  if (!isRecord(v) || typeof v.id !== 'string') return null;
  return {
    id: v.id,
    cwd: filled(v.cwd),
    sessions: num(v.sessions),
    lastActiveAt: filled(v.lastActiveAt),
  };
}

function toSession(v: unknown): ClaudeSession | null {
  if (!isRecord(v) || typeof v.id !== 'string') return null;
  return {
    id: v.id,
    title: filled(v.title) ?? 'Untitled session',
    lastAt: filled(v.lastAt),
    bytes: num(v.bytes),
  };
}

const BLOCKS: Record<string, (v: Record<string, unknown>) => Block> = {
  text: (v) => ({ kind: 'text', text: filled(v.text) ?? '' }),
  tool_use: (v) => ({ kind: 'tool_use', name: filled(v.name) ?? 'tool', input: filled(v.input) ?? '' }),
  tool_result: (v) => ({ kind: 'tool_result', text: filled(v.text) ?? '', isError: v.isError === true }),
  thinking: () => ({ kind: 'thinking' }),
  image: () => ({ kind: 'image' }),
};

function toBlock(v: unknown): Block | null {
  if (!isRecord(v) || typeof v.kind !== 'string') return null;
  const make = BLOCKS[v.kind];
  return make === undefined ? null : make(v);
}

function toEntry(v: unknown): TranscriptEntry | null {
  if (!isRecord(v) || (v.role !== 'user' && v.role !== 'assistant')) return null;
  const blocks = Array.isArray(v.blocks) ? v.blocks.map(toBlock).filter((b): b is Block => b !== null) : [];
  return { uuid: filled(v.uuid) ?? '', at: filled(v.at), role: v.role, blocks };
}

const list = <T>(v: unknown, make: (x: unknown) => T | null): T[] =>
  Array.isArray(v) ? v.map(make).filter((x): x is T => x !== null) : [];

export async function fetchClaudeProjects(): Promise<ClaudeProject[]> {
  const body = await call({ base: base(), path: '/projects', method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  return list(body.projects, toProject);
}

export async function fetchClaudeSessions(project: string): Promise<ClaudeSession[]> {
  const body = await call({ base: base(), path: `/sessions?project=${encodeURIComponent(project)}`, method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  return list(body.sessions, toSession);
}

export async function fetchTranscript(
  project: string,
  id: string,
  offset: number,
  limit: number,
): Promise<TranscriptPage> {
  const body = await call({
    base: base(),
    path: `/sessions/${id}?project=${encodeURIComponent(project)}&offset=${String(offset)}&limit=${String(limit)}`,
    method: 'GET',
  });
  if (!isRecord(body)) throw unexpected();
  return {
    entries: list(body.entries, toEntry),
    total: num(body.total),
    next: typeof body.next === 'number' ? body.next : null,
  };
}

export interface ToolCall {
  name: string;
  input: string;
  result: string | null;
  isError: boolean;
  calledAt: string | null;
  answeredAt: string | null;
}

function toToolCall(v: unknown): ToolCall | null {
  if (!isRecord(v) || typeof v.name !== 'string') return null;
  return {
    name: v.name,
    input: str(v.input),
    result: typeof v.result === 'string' ? v.result : null,
    isError: v.isError === true,
    calledAt: filled(v.calledAt),
    answeredAt: filled(v.answeredAt),
  };
}

const UPDATE_FOR_CALLS = 'Update Metro on this box to see tool calls here.';

export async function fetchToolCall(session: string, toolUse: string): Promise<ToolCall | null> {
  const body = await call({ base: base(), path: `/sessions/${encodeURIComponent(session)}?tool=${encodeURIComponent(toolUse)}`, method: 'GET' }).catch((err: unknown) => {
    throw err instanceof HttpError && err.status === 400 && err.message.includes('project is required') ? new Error(UPDATE_FOR_CALLS) : err;
  });
  if (!isRecord(body) || !('call' in body)) throw new Error(UPDATE_FOR_CALLS);
  return toToolCall(body.call);
}

export async function fetchSessionFile(project: string, id: string): Promise<string> {
  const res = await callRaw({ base: base(), path: `/sessions/${id}?project=${encodeURIComponent(project)}&raw=1`, method: 'GET' });
  if (!(res.headers.get('content-type') ?? '').includes('text/plain'))
    throw new Error('Update Metro on this box from the Server page to open session files.');
  return res.text();
}

export async function saveSessionFile(project: string, id: string, text: string): Promise<void> {
  await callRaw({
    base: base(),
    path: `/sessions/${id}?project=${encodeURIComponent(project)}`,
    method: 'PUT',
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: text,
  });
}

export async function deleteClaudeSession(project: string, id: string): Promise<void> {
  await call({
    base: base(),
    path: `/sessions/${id}?project=${encodeURIComponent(project)}`,
    method: 'DELETE',
  });
}

export async function fetchMemory(project: string): Promise<MemoryListing> {
  const body = await call({ base: base(), path: `/memory?project=${encodeURIComponent(project)}`, method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  const files = Array.isArray(body.files)
    ? body.files.flatMap((f: unknown) =>
        isRecord(f) && typeof f.name === 'string'
          ? [{ name: f.name, modifiedAt: filled(f.modifiedAt) ?? '' }]
          : [],
      )
    : [];
  return { files, index: filled(body.index) };
}

export async function fetchMemoryFile(project: string, name: string): Promise<string> {
  const body = await call({
    base: base(),
    path: `/memory/${encodeURIComponent(name)}?project=${encodeURIComponent(project)}`,
    method: 'GET',
  });
  if (!isRecord(body) || typeof body.content !== 'string') throw unexpected();
  return body.content;
}

export async function deleteMemoryFile(project: string, name: string): Promise<void> {
  await call({
    base: base(),
    path: `/memory/${encodeURIComponent(name)}?project=${encodeURIComponent(project)}`,
    method: 'DELETE',
  });
}

export async function saveMemoryFile(project: string, name: string, content: string, modifiedAt?: string): Promise<void> {
  await call({
    base: base(),
    path: `/memory/${encodeURIComponent(name)}?project=${encodeURIComponent(project)}`,
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(modifiedAt === undefined ? { text: content } : { text: content, modifiedAt }),
  });
}

const SCOPES = ['user', 'project', 'local'] as const;

type SettingsScope = (typeof SCOPES)[number];

const isScope = (v: unknown): v is SettingsScope => SCOPES.some((scope) => scope === v);

export interface ClaudeSettingsFile {
  id: string;
  scope: SettingsScope;
  label: string;
  path: string;
  exists: boolean;
  editable: boolean;
  text: string;
  modifiedAt: string | null;
}

export function toSettingsFile(v: unknown): ClaudeSettingsFile | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !isScope(v.scope) || typeof v.path !== 'string') return null;
  return {
    id: v.id,
    scope: v.scope,
    label: filled(v.label) ?? v.path,
    path: v.path,
    exists: v.exists === true,
    editable: v.editable === true,
    text: typeof v.text === 'string' ? v.text : '',
    modifiedAt: filled(v.modifiedAt),
  };
}

export async function fetchClaudeSettings(): Promise<ClaudeSettingsFile[]> {
  const body = await call({ base: base(), path: '/settings', method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  return list(body.files, toSettingsFile);
}

export async function saveClaudeSettings(id: string, content: string, seenAt: string | null): Promise<ClaudeSettingsFile> {
  const body = await call({
    base: base(),
    path: `/settings/${encodeURIComponent(id)}`,
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: content, seenAt }),
  });
  const file = toSettingsFile(body);
  if (file === null) throw unexpected();
  return file;
}

export const claudeTokenReady = (text: string): boolean => isClaudeToken(text.trim());

export async function claudeCall(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
  return call({
    base: base(),
    path,
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

export interface ClaudeSkill {
  id: string;
  name: string;
  title: string;
  description: string;
  path: string;
  editable: boolean;
  updatedAt: string | null;
  managed?: boolean;
  shadowed?: boolean;
  github?: GitHubSkillOrigin;
}

export interface SkillListing {
  skills: ClaudeSkill[];
  skillSource?: GitHubSkillSource;
  org: BoxSkillSync | null;
}

function toSkill(raw: unknown): ClaudeSkill | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const title = str(raw.title);
  const github = raw.managed === true ? githubSkillOrigin(raw.github) : null;
  return {
    id: raw.id,
    name: raw.name,
    title: title === '' ? raw.name : title,
    description: str(raw.description),
    path: str(raw.path),
    editable: raw.editable !== false && raw.managed !== true,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    ...(raw.managed === true ? { managed: true, shadowed: raw.shadowed === true } : {}),
    ...(github === null ? {} : { github }),
  };
}

const skillOrThrow = (raw: unknown): ClaudeSkill => {
  const skill = toSkill(raw);
  if (skill === null) throw new Error('Metro returned an unexpected response.');
  return skill;
};

const skillPath = (id: string): string => `/skills/${encodeURIComponent(id)}`;

export async function fetchClaudeSkills(): Promise<SkillListing> {
  const body = await claudeCall('GET', '/skills');
  if (!isRecord(body)) return { skills: [], org: null };
  return { skills: Array.isArray(body.skills) ? body.skills.flatMap((raw) => toSkill(raw) ?? []) : [], skillSource: githubSkillSource(body.skillSource), org: toBoxSkillSync(body.org) };
}

export async function syncBoxSkills(): Promise<void> {
  await claudeCall('POST', '/skills/sync');
}

export async function fetchClaudeSkill(id: string): Promise<ClaudeSkill & { text: string }> {
  const body = await claudeCall('GET', skillPath(id));
  const skill = skillOrThrow(body);
  return { ...skill, text: isRecord(body) && typeof body.text === 'string' ? body.text : '' };
}

export async function saveClaudeSkill(id: string, text: string, seenAt: string | null): Promise<ClaudeSkill> {
  return skillOrThrow(await claudeCall('PUT', skillPath(id), seenAt === null ? { text } : { text, seenAt }));
}

export async function createClaudeSkill(name: string): Promise<ClaudeSkill> {
  return skillOrThrow(await claudeCall('POST', '/skills', { name }));
}

export async function deleteClaudeSkill(id: string): Promise<void> {
  await claudeCall('DELETE', skillPath(id));
}

export function pickHomeProject(projects: ClaudeProject[]): string | null {
  let best: ClaudeProject | null = null;
  for (const project of projects) {
    if (best === null || (project.lastActiveAt ?? '') > (best.lastActiveAt ?? '')) best = project;
  }
  return best?.id ?? null;
}
