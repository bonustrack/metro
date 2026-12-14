import { isClaudeToken } from '@metro-labs/core/claude-token';
import { filled, isRecord, str } from '../read.js';
import { daemonBase } from '../auth/daemon.js';
import { call, callRaw } from './client.js';

export interface ClaudeProject {
  id: string;
  cwd: string | null;
  sessions: number;
  lastActiveAt: string | null;
  memoryMoved: boolean;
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
    memoryMoved: v.memoryMoved === true,
  };
}

export function toSession(v: unknown): ClaudeSession | null {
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

export function toEntry(v: unknown): TranscriptEntry | null {
  if (!isRecord(v) || (v.role !== 'user' && v.role !== 'assistant')) return null;
  const blocks = Array.isArray(v.blocks) ? v.blocks.map(toBlock).filter((b): b is Block => b !== null) : [];
  return { uuid: filled(v.uuid) ?? '', at: filled(v.at), role: v.role, blocks };
}

export const list = <T>(v: unknown, make: (x: unknown) => T | null): T[] =>
  Array.isArray(v) ? v.map(make).filter((x): x is T => x !== null) : [];

export async function fetchClaudeProjects(): Promise<ClaudeProject[]> {
  const body = await call({ base: base(), path: '/projects', method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  return list(body.projects, toProject);
}

export async function fetchMemoryProject(): Promise<string | null> {
  const body = await call({ base: base(), path: '/projects', method: 'GET' });
  if (!isRecord(body)) throw unexpected();
  return filled(body.memoryProject) ?? list(body.projects, toProject).find((project) => project.memoryMoved)?.id ?? null;
}

export interface ToolCall {
  name: string;
  input: string;
  result: string | null;
  isError: boolean;
  calledAt: string | null;
  answeredAt: string | null;
}

export function toToolCall(v: unknown): ToolCall | null {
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

export async function saveSessionFile(project: string, id: string, text: string): Promise<void> {
  await callRaw({
    base: base(),
    path: `/sessions/${id}?project=${encodeURIComponent(project)}`,
    method: 'PUT',
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: text,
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
