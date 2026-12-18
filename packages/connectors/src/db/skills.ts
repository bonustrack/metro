import { and, asc, eq, exists } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { openBytes } from '../secrets.js';
import { BEARER_ROW, bearerOf, bearerSources, JOINED, type Bearer } from './bearers.js';
import type { Database } from './database.js';
import { grantReaches, memberHeld } from './member-access.js';
import type { MemberIdentity } from './member-tokens.js';
import { itemGrants } from './role-schema.js';
import { agents } from './schema.js';
import { skillAgents, skillBlobs, skillFiles, skills } from './skill-schema.js';

export interface FileRow {
  path: string;
  sha256: string;
  size: number;
  executable: boolean;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  revision: number;
}

export async function agentSkills(db: Database, owner: string, agent: string): Promise<AgentSkill[]> {
  return db
    .select({ id: skills.id, name: skills.name, description: skills.description, revision: skills.revision })
    .from(skillAgents)
    .innerJoin(skills, and(eq(skills.id, skillAgents.skill), eq(skills.owner, owner)))
    .innerJoin(agents, and(eq(agents.id, skillAgents.agent), eq(agents.owner, owner)))
    .where(eq(skillAgents.agent, agent))
    .orderBy(asc(skills.name));
}

export interface BearerSkills {
  bearer: Bearer | null;
  skills: AgentSkill[];
}

export async function bearerWithSkills(db: Database, tokenHash: string): Promise<BearerSkills> {
  const on = bearerSources(db, tokenHash);
  const rows = await db
    .select({ ...on.fields, skill: { id: skills.id, name: skills.name, description: skills.description, revision: skills.revision } })
    .from(BEARER_ROW)
    .leftJoin(on.box, JOINED)
    .leftJoin(on.key, JOINED)
    .leftJoin(on.member, JOINED)
    .leftJoin(skillAgents, eq(skillAgents.agent, on.agent))
    .leftJoin(skills, and(eq(skills.id, skillAgents.skill), eq(skills.owner, on.owner)))
    .orderBy(asc(skills.name));
  return { bearer: rows[0] === undefined ? null : bearerOf(rows[0]), skills: rows.flatMap((row) => (row.skill === null ? [] : [row.skill])) };
}

export async function memberSkills(db: Database, identity: MemberIdentity): Promise<AgentSkill[]> {
  const granted = exists(db.select({ id: itemGrants.id }).from(itemGrants).where(and(eq(itemGrants.skill, skills.id), grantReaches(db, identity.owner, identity.membership))));
  return db
    .select({ id: skills.id, name: skills.name, description: skills.description, revision: skills.revision })
    .from(skills)
    .where(and(eq(skills.owner, identity.owner), memberHeld(db, identity), identity.admin ? undefined : granted))
    .orderBy(asc(skills.name));
}

export async function revisionFiles(db: Database, skill: string, revision: number): Promise<FileRow[]> {
  return db
    .select({ path: skillFiles.path, sha256: skillFiles.sha256, size: skillFiles.size, executable: skillFiles.executable })
    .from(skillFiles)
    .where(and(eq(skillFiles.skill, skill), eq(skillFiles.revision, revision)))
    .orderBy(asc(skillFiles.path));
}

export async function openSkillBlob(db: Database, key: Buffer, owner: string, sha256: string): Promise<Buffer> {
  const rows = await db.select({ body: skillBlobs.body }).from(skillBlobs).where(and(eq(skillBlobs.owner, owner), eq(skillBlobs.sha256, sha256)));
  const body = rows[0]?.body;
  if (body === undefined) throw new ApiError('A file of this skill is no longer stored.', 409);
  return openBytes(key, owner, sha256, body, 'skill');
}
