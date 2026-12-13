import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from '../db/client.js';
import { skillAgentIds, skillsUsage, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import { agentSkills as assignedSkills, openSkillBlob, revisionFiles, type FileRow } from '@metro-labs/connectors/db/skills';
import { fileType, textOf } from '@metro-labs/connectors/skill-files';
import { listSkillRows, ownedAgents, revisionOf, revisionsOf, skillOf, type RevisionRow } from '../db/skills.js';
import { accessOf, maySkill } from '../roles/access.js';
import { mayBeText } from './files.js';
import { limitsOf, noSkill, sealKey, skillId, skillRow, type Caller, type SkillRow, type SkillsDeps } from './model.js';

export interface SkillFile {
  path: string;
  size: number;
  sha256: string;
  executable: boolean;
  type: string;
  text: string | null;
}

export interface RevisionView {
  revision: number;
  createdAt: number;
  createdBy: string | null;
  size: number;
}

export class RawFile {
  constructor(readonly bytes: Buffer, readonly type: string, readonly name: string) {}
}

const revisionView = (row: RevisionRow): RevisionView => ({ revision: row.revision, createdAt: row.createdAt, createdBy: row.createdBy, size: row.size });

export async function skillViews(db: Database, owner: string, ids?: readonly string[]): Promise<SkillRow[]> {
  const rows = await listSkillRows(db, owner, ids);
  const agents = await skillAgentIds(db, owner, rows.map((row) => row.id));
  return rows.map((row) => skillRow(row, agents.get(row.id) ?? []));
}

export async function skillView(db: Database, owner: string, id: string): Promise<SkillRow> {
  const [view] = await skillViews(db, owner, [id]);
  if (view === undefined) throw noSkill();
  return view;
}

export async function foundSkill(db: Database, owner: string, rawId: string): Promise<SkillRecord> {
  const skill = await skillOf(db, owner, skillId(rawId));
  if (skill === null) throw noSkill();
  return skill;
}

export async function readableSkill(db: Database, caller: Caller, rawId: string): Promise<SkillRecord> {
  const skill = await foundSkill(db, caller.owner, rawId);
  if (!maySkill(await accessOf(db, caller.session), skill.id)) throw noSkill();
  return skill;
}

const ordered = (files: readonly FileRow[]): FileRow[] => [...files].sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)));

async function fileViews(deps: SkillsDeps, owner: string, files: readonly FileRow[]): Promise<SkillFile[]> {
  const key = sealKey(deps);
  const views: SkillFile[] = [];
  for (const file of ordered(files)) {
    const type = fileType(file.path);
    const text = mayBeText(type, file.size) ? textOf(await openSkillBlob(deps.db(), key, owner, file.sha256)) : null;
    views.push({ path: file.path, size: file.size, sha256: file.sha256, executable: file.executable, type, text });
  }
  return views;
}

export async function listSkills(deps: SkillsDeps, caller: Caller): Promise<{ skills: SkillRow[]; usage: { used: number; limit: number } | null }> {
  const access = await accessOf(deps.db(), caller.session);
  const skills = (await skillViews(deps.db(), caller.owner)).filter((skill) => maySkill(access, skill.id));
  return { skills, usage: access.admin ? { used: await skillsUsage(deps.db(), caller.owner), limit: limitsOf(deps).usage } : null };
}

export async function readSkill(deps: SkillsDeps, caller: Caller, rawId: string): Promise<{ skill: SkillRow; files: SkillFile[]; revisions: RevisionView[] }> {
  const record = await readableSkill(deps.db(), caller, rawId);
  const files = await fileViews(deps, caller.owner, await revisionFiles(deps.db(), record.id, record.revision));
  const revisions = (await revisionsOf(deps.db(), record.id)).map(revisionView);
  return { skill: await skillView(deps.db(), caller.owner, record.id), files, revisions };
}

function revisionNumber(raw: string | null, fallback: number): number {
  if (raw === null || raw === '') return fallback;
  const n = /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : 0;
  if (n === 0) throw new ApiError('no such revision', 404);
  return n;
}

export async function readRevision(deps: SkillsDeps, caller: Caller, rawId: string, rawRevision: string): Promise<RevisionView & { files: SkillFile[] }> {
  const record = await readableSkill(deps.db(), caller, rawId);
  const row = await revisionOf(deps.db(), record.id, revisionNumber(rawRevision, 0));
  if (row === null) throw new ApiError('no such revision', 404);
  const files = await fileViews(deps, caller.owner, await revisionFiles(deps.db(), record.id, row.revision));
  return { ...revisionView(row), files };
}

export async function downloadFile(deps: SkillsDeps, caller: Caller, rawId: string, path: string, rawRevision: string | null): Promise<RawFile> {
  const record = await readableSkill(deps.db(), caller, rawId);
  const files = await revisionFiles(deps.db(), record.id, revisionNumber(rawRevision, record.revision));
  const file = files.find((row) => row.path === path);
  if (file === undefined) throw new ApiError('no such file', 404);
  const bytes = await openSkillBlob(deps.db(), sealKey(deps), caller.owner, file.sha256);
  return new RawFile(bytes, fileType(file.path), file.path.split('/').at(-1) ?? file.path);
}

export async function agentSkills(deps: SkillsDeps, caller: Caller, rawAgent: string): Promise<{ skills: SkillRow[] }> {
  const agent = parseId(rawAgent);
  const found = agent === null ? [] : await ownedAgents(deps.db(), caller.owner, [agent]);
  if (agent === null || found.length === 0) throw new ApiError('no such agent', 404);
  const access = await accessOf(deps.db(), caller.session);
  const given = (await assignedSkills(deps.db(), caller.owner, agent)).map((skill) => skill.id).filter((id) => maySkill(access, id));
  return { skills: await skillViews(deps.db(), caller.owner, given) };
}
