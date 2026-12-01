import { filled, isRecord, recordOf, str } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { JSON_HEADERS } from './client.js';
import { orgCall } from './org-connectors.js';

export type SkillSourceStatus = 'pending' | 'ok' | 'error';

export interface SkillSource {
  id: string;
  repository: string;
  ref: string;
  folder: string;
  commit: string | null;
  status: SkillSourceStatus;
  problem: string | null;
  syncedAt: number | null;
  skills: number;
}

export interface NewSkillSource {
  repository: string;
  ref: string;
  folder: string;
  token: string;
}

export interface SkillSourceChange {
  ref?: string;
  folder?: string;
  token?: string;
}

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const COMMIT = /^[a-f0-9]{40}$/;

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const base = (): string => `${builtInDaemon()}/api/skill-sources`;
const statusOf = (value: unknown): SkillSourceStatus => (value === 'ok' || value === 'error' ? value : 'pending');
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);

export function toSkillSource(value: unknown): SkillSource | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || typeof value.repository !== 'string' || value.repository === '') return null;
  return {
    id: value.id,
    repository: value.repository,
    ref: str(value.ref),
    folder: str(value.folder),
    commit: filled(value.commit),
    status: statusOf(value.status),
    problem: filled(value.problem),
    syncedAt: time(value.syncedAt),
    skills: count(value.skills),
  };
}

function oneSource(body: unknown): SkillSource {
  const source = toSkillSource(recordOf(body).source);
  if (source === null) throw unexpected();
  return source;
}

const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

const trimmed = (value: string | undefined): string | undefined => (value === undefined ? undefined : value.trim());

export async function fetchSkillSources(): Promise<SkillSource[]> {
  const body = recordOf(await orgCall({ method: 'GET', base: base() }));
  if (!Array.isArray(body.sources)) throw unexpected();
  return body.sources.map(toSkillSource).filter((source): source is SkillSource => source !== null);
}

export const addSkillSource = async (input: NewSkillSource): Promise<SkillSource> =>
  oneSource(await orgCall({ method: 'POST', base: base(), ...json({ repository: input.repository.trim(), ref: input.ref.trim(), folder: input.folder.trim(), token: input.token.trim() }) }));

export async function changeOrgSkillSource(id: string, change: SkillSourceChange): Promise<SkillSource> {
  const body: SkillSourceChange = {};
  const ref = trimmed(change.ref);
  const folder = trimmed(change.folder);
  const token = trimmed(change.token);
  if (ref !== undefined && ref !== '') body.ref = ref;
  if (folder !== undefined) body.folder = folder;
  if (token !== undefined && token !== '') body.token = token;
  return oneSource(await orgCall({ method: 'PUT', base: base(), path: `/${id}`, ...json(body) }));
}

export const syncSkillSource = async (id: string): Promise<SkillSource> => oneSource(await orgCall({ method: 'POST', base: base(), path: `/${id}/sync` }));

export async function removeSkillSource(id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: base(), path: `/${id}` });
}

const segments = (text: string): string[] => text.split('/').filter((part) => part !== '').map(encodeURIComponent);

export function sourceFileUrl(source: Pick<SkillSource, 'repository' | 'ref' | 'commit' | 'folder'>, skill: string, path = 'SKILL.md'): string | null {
  if (!REPOSITORY.test(source.repository)) return null;
  const at = source.commit !== null && COMMIT.test(source.commit) ? source.commit : source.ref;
  if (at === '') return `https://github.com/${segments(source.repository).join('/')}`;
  return `https://github.com/${[...segments(source.repository), 'blob', encodeURIComponent(at), ...segments(source.folder), ...segments(skill), ...segments(path)].join('/')}`;
}

export const sourceUrl = (source: Pick<SkillSource, 'repository'>): string | null =>
  REPOSITORY.test(source.repository) ? `https://github.com/${segments(source.repository).join('/')}` : null;
