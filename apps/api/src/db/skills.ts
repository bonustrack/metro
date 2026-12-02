import { and, asc, desc, eq, getTableColumns, inArray, ne, notInArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { agents, skillAgents, skillFiles, skillRevisions, skills } from './schema.js';

export type SkillRecord = typeof skills.$inferSelect;
export type SkillOrigin = SkillRecord['origin'];

export interface SkillListRow extends SkillRecord {
  size: number;
  updatedBy: string | null;
}

export interface FileRow {
  path: string;
  sha256: string;
  size: number;
  executable: boolean;
}

export interface RevisionRow {
  revision: number;
  size: number;
  createdBy: string | null;
  createdAt: number;
}

export interface AgentLoad {
  skills: number;
  bytes: number;
}

const REVISIONS_LISTED = 200;

const current = and(eq(skillRevisions.skill, skills.id), eq(skillRevisions.revision, skills.revision));

const listColumns = { ...getTableColumns(skills), size: sql<number>`coalesce(${skillRevisions.size}, 0)::float8`, updatedBy: skillRevisions.createdBy };

export async function listSkillRows(db: Database, owner: string, ids?: readonly string[]): Promise<SkillListRow[]> {
  if (ids?.length === 0) return [];
  const scope = ids === undefined ? eq(skills.owner, owner) : and(eq(skills.owner, owner), inArray(skills.id, [...ids]));
  const rows = await db.select(listColumns).from(skills).leftJoin(skillRevisions, current).where(scope).orderBy(asc(skills.name));
  return rows;
}

export async function skillAgentIds(db: Database, owner: string, ids: readonly string[]): Promise<Map<string, string[]>> {
  const held = new Map<string, string[]>();
  if (ids.length === 0) return held;
  const rows = await db
    .select({ skill: skillAgents.skill, agent: skillAgents.agent })
    .from(skillAgents)
    .innerJoin(agents, and(eq(agents.id, skillAgents.agent), eq(agents.owner, owner)))
    .where(inArray(skillAgents.skill, [...ids]))
    .orderBy(asc(skillAgents.agent));
  for (const row of rows) held.set(row.skill, [...(held.get(row.skill) ?? []), row.agent]);
  return held;
}

export async function skillOf(db: Database, owner: string, id: string): Promise<SkillRecord | null> {
  const rows = await db.select().from(skills).where(and(eq(skills.owner, owner), eq(skills.id, id)));
  return rows[0] ?? null;
}

export async function skillNamed(db: Database, owner: string, name: string): Promise<SkillRecord | null> {
  const rows = await db.select().from(skills).where(and(eq(skills.owner, owner), eq(skills.name, name)));
  return rows[0] ?? null;
}

export async function revisionFiles(db: Database, skill: string, revision: number): Promise<FileRow[]> {
  return db
    .select({ path: skillFiles.path, sha256: skillFiles.sha256, size: skillFiles.size, executable: skillFiles.executable })
    .from(skillFiles)
    .where(and(eq(skillFiles.skill, skill), eq(skillFiles.revision, revision)))
    .orderBy(asc(skillFiles.path));
}

const revisionColumns = { revision: skillRevisions.revision, size: skillRevisions.size, createdBy: skillRevisions.createdBy, createdAt: skillRevisions.createdAt };

export async function revisionOf(db: Database, skill: string, revision: number): Promise<RevisionRow | null> {
  const rows = await db.select(revisionColumns).from(skillRevisions).where(and(eq(skillRevisions.skill, skill), eq(skillRevisions.revision, revision)));
  return rows[0] ?? null;
}

export async function revisionsOf(db: Database, skill: string): Promise<RevisionRow[]> {
  return db.select(revisionColumns).from(skillRevisions).where(eq(skillRevisions.skill, skill)).orderBy(desc(skillRevisions.revision)).limit(REVISIONS_LISTED);
}

export async function insertSkill(db: Database, row: Omit<SkillRecord, 'revision'>): Promise<void> {
  await db.insert(skills).values({ ...row, revision: 0 });
}

export interface RevisionInput {
  skill: string;
  revision: number;
  description: string;
  files: readonly FileRow[];
  by: string | null;
  now: number;
}

export async function insertRevision(db: Database, input: RevisionInput): Promise<void> {
  const size = input.files.reduce((sum, file) => sum + file.size, 0);
  await db.insert(skillRevisions).values({ skill: input.skill, revision: input.revision, size, createdBy: input.by, createdAt: input.now });
  await db.insert(skillFiles).values(input.files.map((file) => ({ ...file, skill: input.skill, revision: input.revision })));
  await db.update(skills).set({ revision: input.revision, description: input.description, updatedAt: input.now }).where(eq(skills.id, input.skill));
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

export async function agentSkillIds(db: Database, owner: string, agent: string): Promise<string[]> {
  const rows = await db
    .select({ skill: skillAgents.skill })
    .from(skillAgents)
    .innerJoin(skills, and(eq(skills.id, skillAgents.skill), eq(skills.owner, owner)))
    .where(eq(skillAgents.agent, agent));
  return rows.map((row) => row.skill);
}

export async function agentLoads(db: Database, owner: string, ids: readonly string[], except: string): Promise<Map<string, AgentLoad>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ agent: skillAgents.agent, skills: sql<number>`count(*)::float8`, bytes: sql<number>`coalesce(sum(${skillRevisions.size}), 0)::float8` })
    .from(skillAgents)
    .innerJoin(skills, and(eq(skills.id, skillAgents.skill), eq(skills.owner, owner), ne(skills.id, except)))
    .leftJoin(skillRevisions, current)
    .where(inArray(skillAgents.agent, [...ids]))
    .groupBy(skillAgents.agent);
  return new Map(rows.map((row) => [row.agent, { skills: row.skills, bytes: row.bytes }]));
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

export async function giveSkill(db: Database, skill: string, agent: string, by: string, now: number): Promise<void> {
  await db.insert(skillAgents).values({ skill, agent, createdBy: by, createdAt: now }).onConflictDoNothing();
}
