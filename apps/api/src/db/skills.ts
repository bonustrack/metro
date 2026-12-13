import { and, asc, desc, eq, getTableColumns, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { currentRevision, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import type { Database } from './client.js';
import { agents, skillAgents, skillFiles, skillRevisions, skills } from './schema.js';

export interface SkillListRow extends SkillRecord {
  size: number;
  updatedBy: string | null;
}

export interface RevisionRow {
  revision: number;
  size: number;
  createdBy: string | null;
  createdAt: number;
}

const REVISIONS_LISTED = 200;

const listColumns = { ...getTableColumns(skills), size: sql<number>`coalesce(${skillRevisions.size}, 0)::float8`, updatedBy: skillRevisions.createdBy };

export async function listSkillRows(db: Database, owner: string, ids?: readonly string[]): Promise<SkillListRow[]> {
  if (ids?.length === 0) return [];
  const scope = ids === undefined ? eq(skills.owner, owner) : and(eq(skills.owner, owner), inArray(skills.id, [...ids]));
  const rows = await db.select(listColumns).from(skills).leftJoin(skillRevisions, currentRevision).where(scope).orderBy(asc(skills.name));
  return rows;
}

export async function skillOf(db: Database, owner: string, id: string): Promise<SkillRecord | null> {
  const rows = await db.select().from(skills).where(and(eq(skills.owner, owner), eq(skills.id, id)));
  return rows[0] ?? null;
}

const revisionColumns = { revision: skillRevisions.revision, size: skillRevisions.size, createdBy: skillRevisions.createdBy, createdAt: skillRevisions.createdAt };

export async function revisionOf(db: Database, skill: string, revision: number): Promise<RevisionRow | null> {
  const rows = await db.select(revisionColumns).from(skillRevisions).where(and(eq(skillRevisions.skill, skill), eq(skillRevisions.revision, revision)));
  return rows[0] ?? null;
}

export async function revisionsOf(db: Database, skill: string): Promise<RevisionRow[]> {
  return db.select(revisionColumns).from(skillRevisions).where(eq(skillRevisions.skill, skill)).orderBy(desc(skillRevisions.revision)).limit(REVISIONS_LISTED);
}

export async function dropRevisions(db: Database, skill: string, keep: number | null): Promise<string[]> {
  const files = keep === null ? eq(skillFiles.skill, skill) : and(eq(skillFiles.skill, skill), ne(skillFiles.revision, keep));
  const shas = await db.selectDistinct({ sha256: skillFiles.sha256 }).from(skillFiles).where(files);
  await db.delete(skillRevisions).where(keep === null ? eq(skillRevisions.skill, skill) : and(eq(skillRevisions.skill, skill), ne(skillRevisions.revision, keep)));
  return shas.map((row) => row.sha256);
}

export async function deleteSkillRows(db: Database, owner: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const shas = await db.selectDistinct({ sha256: skillFiles.sha256 }).from(skillFiles).innerJoin(skills, eq(skills.id, skillFiles.skill)).where(and(eq(skills.owner, owner), inArray(skills.id, [...ids])));
  await db.delete(skills).where(and(eq(skills.owner, owner), inArray(skills.id, [...ids])));
  return shas.map((row) => row.sha256);
}

export async function ownedAgents(db: Database, owner: string, ids: readonly string[]): Promise<{ id: string; name: string | null }[]> {
  if (ids.length === 0) return [];
  return db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.owner, owner), inArray(agents.id, [...ids])));
}

export async function setSkillAgentRows(db: Database, skill: string, ids: readonly string[], by: string, now: number): Promise<void> {
  const keep = [...ids];
  await db.delete(skillAgents).where(keep.length === 0 ? eq(skillAgents.skill, skill) : and(eq(skillAgents.skill, skill), notInArray(skillAgents.agent, keep)));
  if (keep.length === 0) return;
  await db
    .insert(skillAgents)
    .values(keep.map((agent) => ({ skill, agent, createdBy: by, createdAt: now })))
    .onConflictDoNothing();
}

export async function dropAgentSkills(db: Database, agent: string): Promise<void> {
  await db.delete(skillAgents).where(eq(skillAgents.agent, agent));
}
