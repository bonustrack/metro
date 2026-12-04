import { filled, isRecord, recordOf, str } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { callRaw, HttpError, JSON_HEADERS } from './client.js';
import { orgCall, orgInit } from './org-connectors.js';

export type SkillOrigin = 'page' | 'github' | 'import';

export interface SkillRow {
  id: string;
  name: string;
  description: string;
  origin: SkillOrigin;
  source: string | null;
  revision: number;
  size: number;
  updatedAt: number | null;
  updatedBy: string | null;
  agents: string[];
}

export interface SkillUsage {
  used: number;
  limit: number;
}

export interface SkillList {
  skills: SkillRow[];
  usage: SkillUsage | null;
}

export interface SkillFile {
  path: string;
  size: number;
  sha256: string;
  executable: boolean;
  type: string;
  text: string | null;
}

export interface SkillRevisionRow {
  revision: number;
  createdAt: number | null;
  createdBy: string | null;
  size: number;
}

export interface SkillDetail {
  skill: SkillRow;
  files: SkillFile[];
  revisions: SkillRevisionRow[];
}

export interface SkillRevision {
  revision: number;
  createdAt: number | null;
  createdBy: string | null;
  files: SkillFile[];
}

interface FileFlags {
  path: string;
  executable?: boolean;
}

export type SkillFileInput = (FileFlags & { text: string }) | (FileFlags & { base64: string }) | (FileFlags & { keep: string });

export interface SkillUpload {
  sha256: string;
  size: number;
}

export type SkillBody = Blob | ArrayBuffer;

export interface CopiedSkill {
  id: string;
  name: string;
  copy: string;
}

export interface SkippedSkill {
  id: string;
  name: string | null;
  reason: string;
}

export interface CopiedSkills {
  organization: string;
  copied: CopiedSkill[];
  skipped: SkippedSkill[];
}

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const base = (): string => `${builtInDaemon()}/api/skills`;
const agentsBase = (): string => `${builtInDaemon()}/api/agents`;

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const revisionOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []);
const originOf = (value: unknown): SkillOrigin => (value === 'github' || value === 'import' ? value : 'page');

export function toSkillRow(value: unknown): SkillRow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || typeof value.name !== 'string' || value.name === '') return null;
  return {
    id: value.id,
    name: value.name,
    description: str(value.description),
    origin: originOf(value.origin),
    source: filled(value.source),
    revision: revisionOf(value.revision) ?? 1,
    size: count(value.size),
    updatedAt: time(value.updatedAt),
    updatedBy: filled(value.updatedBy),
    agents: strings(value.agents),
  };
}

const rows = (value: unknown): SkillRow[] => (Array.isArray(value) ? value.map(toSkillRow).filter((row): row is SkillRow => row !== null) : []);

function oneSkill(value: unknown): SkillRow {
  const row = toSkillRow(recordOf(value).skill);
  if (row === null) throw unexpected();
  return row;
}

function usageOf(value: unknown): SkillUsage | null {
  if (!isRecord(value) || typeof value.limit !== 'number' || !(value.limit > 0)) return null;
  return { used: count(value.used), limit: value.limit };
}

function toSkillFile(value: unknown): SkillFile | null {
  if (!isRecord(value) || typeof value.path !== 'string' || value.path === '' || typeof value.sha256 !== 'string' || value.sha256 === '') return null;
  return { path: value.path, size: count(value.size), sha256: value.sha256, executable: value.executable === true, type: str(value.type), text: typeof value.text === 'string' ? value.text : null };
}

const files = (value: unknown): SkillFile[] => (Array.isArray(value) ? value.map(toSkillFile).filter((file): file is SkillFile => file !== null) : []);

function toRevisionRow(value: unknown): SkillRevisionRow | null {
  const revision = isRecord(value) ? revisionOf(value.revision) : null;
  if (!isRecord(value) || revision === null) return null;
  return { revision, createdAt: time(value.createdAt), createdBy: filled(value.createdBy), size: count(value.size) };
}

const revisions = (value: unknown): SkillRevisionRow[] => (Array.isArray(value) ? value.map(toRevisionRow).filter((row): row is SkillRevisionRow => row !== null) : []);

export function toSkillList(body: unknown): SkillList {
  if (!isRecord(body) || !Array.isArray(body.skills)) throw unexpected();
  return { skills: rows(body.skills), usage: usageOf(body.usage) };
}

export function toSkillDetail(body: unknown): SkillDetail {
  return { skill: oneSkill(body), files: files(recordOf(body).files), revisions: revisions(recordOf(body).revisions) };
}

export function toSkillRevision(body: unknown): SkillRevision {
  const revision = isRecord(body) ? revisionOf(body.revision) : null;
  if (!isRecord(body) || revision === null) throw unexpected();
  return { revision, createdAt: time(body.createdAt), createdBy: filled(body.createdBy), files: files(body.files) };
}

const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

const filePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

export const fetchOrgSkills = async (): Promise<SkillList> => toSkillList(await orgCall({ method: 'GET', base: base() }));

export const fetchOrgSkill = async (id: string): Promise<SkillDetail> => toSkillDetail(await orgCall({ method: 'GET', base: base(), path: `/${id}` }));

export const fetchSkillRevision = async (id: string, revision: number): Promise<SkillRevision> =>
  toSkillRevision(await orgCall({ method: 'GET', base: base(), path: `/${id}/revisions/${String(revision)}` }));

export async function downloadSkillFile(id: string, path: string, revision?: number): Promise<Blob> {
  const query = revision === undefined ? '' : `?revision=${String(revision)}`;
  const res = await callRaw(orgInit({ method: 'GET', base: base(), path: `/${id}/files/${filePath(path)}${query}` }));
  return res.blob();
}

export const createOrgSkill = async (name: string, list?: SkillFileInput[]): Promise<SkillRow> =>
  oneSkill(await orgCall({ method: 'POST', base: base(), ...json(list === undefined ? { name } : { name, files: list }) }));

export const saveOrgSkill = async (id: string, revision: number, list: SkillFileInput[]): Promise<SkillRow> =>
  oneSkill(await orgCall({ method: 'PUT', base: base(), path: `/${id}`, ...json({ revision, files: list }) }));

export async function uploadSkillBytes(id: string, body: SkillBody): Promise<SkillUpload> {
  const answer = recordOf(await orgCall({ method: 'PUT', base: base(), path: `/${id}/uploads`, headers: { 'content-type': 'application/octet-stream' }, body }));
  if (typeof answer.sha256 !== 'string' || answer.sha256 === '') throw unexpected();
  return { sha256: answer.sha256, size: count(answer.size) };
}

export const restoreSkillRevision = async (id: string, revision: number): Promise<SkillRow> =>
  oneSkill(await orgCall({ method: 'POST', base: base(), path: `/${id}/restore`, ...json({ revision }) }));

export async function deleteOrgSkill(id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: base(), path: `/${id}` });
}

export async function setSkillAgents(id: string, agents: string[]): Promise<string[]> {
  const answer = recordOf(await orgCall({ method: 'PUT', base: base(), path: `/${id}/agents`, ...json({ agents }) }));
  if (!Array.isArray(answer.agents)) throw unexpected();
  return strings(answer.agents);
}

export async function fetchAgentSkills(agent: string): Promise<SkillRow[]> {
  const answer = recordOf(await orgCall({ method: 'GET', base: agentsBase(), path: `/${agent}/skills` }));
  if (!Array.isArray(answer.skills)) throw unexpected();
  return rows(answer.skills);
}

function toCopiedSkill(value: unknown): CopiedSkill | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.copy !== 'string' || value.copy === '') return null;
  return { id: value.id, name: value.name, copy: value.copy };
}

function toSkippedSkill(value: unknown): SkippedSkill | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.reason !== 'string') return null;
  return { id: value.id, name: filled(value.name), reason: value.reason };
}

export function toCopiedSkills(body: unknown, organization: string): CopiedSkills {
  if (!isRecord(body) || body.organization !== organization || !Array.isArray(body.copied) || !Array.isArray(body.skipped)) throw unexpected();
  return {
    organization,
    copied: body.copied.map(toCopiedSkill).filter((row): row is CopiedSkill => row !== null),
    skipped: body.skipped.map(toSkippedSkill).filter((row): row is SkippedSkill => row !== null),
  };
}

export const copyOrgSkills = async (organization: string, skills: string[]): Promise<CopiedSkills> =>
  toCopiedSkills(await orgCall({ method: 'POST', base: base(), path: '/copy', ...json({ organization, skills }) }), organization);

export const isStaleSave = (err: unknown): boolean => err instanceof HttpError && err.status === 409;
