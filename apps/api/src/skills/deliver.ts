import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_HASH, skillSetHash } from '@metro-labs/core/skill-source';
import { ApiError } from '@metro-labs/http/api-error';
import { agentSkillIds, listSkillRows, revisionFiles, type FileRow } from '../db/skills.js';
import { sealKey, type SkillsDeps } from './model.js';
import { openBlob } from './revise.js';

export interface DeliveredFile {
  path: string;
  sha256: string;
  size: number;
  executable: boolean;
  base64: string;
}

export interface DeliveredSkill {
  name: string;
  description: string;
  revision: number;
  files: DeliveredFile[];
}

export type DeliveredSet = { same: true } | { set: string; skills: DeliveredSkill[] };

export function haveOf(body: unknown): string | null {
  const have = isRecord(body) ? body.have : undefined;
  if (have === undefined || have === null) return null;
  if (typeof have !== 'string' || !SKILL_HASH.test(have)) throw new ApiError('have must be the SHA-256 of a skill set, or null.', 400);
  return have;
}

export async function agentSkillSet(deps: SkillsDeps, owner: string, agent: string, have: string | null): Promise<DeliveredSet> {
  const db = deps.db();
  const rows = await listSkillRows(db, owner, await agentSkillIds(db, owner, agent));
  const listed: { name: string; description: string; revision: number; files: FileRow[] }[] = [];
  for (const row of rows) listed.push({ name: row.name, description: row.description, revision: row.revision, files: await revisionFiles(db, row.id, row.revision) });
  const set = skillSetHash(listed);
  if (have === set) return { same: true };
  const key = sealKey(deps);
  const skills: DeliveredSkill[] = [];
  for (const skill of listed) {
    const files: DeliveredFile[] = [];
    for (const file of skill.files) files.push({ ...file, base64: (await openBlob(db, key, owner, file.sha256)).toString('base64') });
    skills.push({ ...skill, files });
  }
  return { set, skills };
}
