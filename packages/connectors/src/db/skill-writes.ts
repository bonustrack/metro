import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from './database.js';
import { agents } from './schema.js';
import { skillAgents, skillBlobs, skillFiles, skillRevisions, skills } from './skill-schema.js';
import type { FileRow } from './skills.js';

export type SkillRecord = typeof skills.$inferSelect;
export type SkillOrigin = SkillRecord['origin'];

export interface SealedBlob {
  sha256: string;
  size: number;
  body: string;
}

export interface AgentLoad {
  skills: number;
  bytes: number;
}

export interface RevisionInput {
  skill: string;
  revision: number;
  description: string;
  files: readonly FileRow[];
  by: string | null;
  now: number;
}

export const currentRevision = and(eq(skillRevisions.skill, skills.id), eq(skillRevisions.revision, skills.revision));

export async function lockSkills(db: Database, owner: string): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`metro-skills:${owner}`}, 0))`);
}

export async function skillsUsage(db: Database, owner: string): Promise<number> {
  const rows = await db.select({ used: sql<number>`coalesce(sum(${skillBlobs.size}), 0)::float8` }).from(skillBlobs).where(eq(skillBlobs.owner, owner));
  return rows[0]?.used ?? 0;
}

export async function blobSizes(db: Database, owner: string, shas: readonly string[]): Promise<Map<string, number>> {
  if (shas.length === 0) return new Map();
  const rows = await db
    .select({ sha256: skillBlobs.sha256, size: skillBlobs.size })
    .from(skillBlobs)
    .where(and(eq(skillBlobs.owner, owner), inArray(skillBlobs.sha256, [...new Set(shas)])));
  return new Map(rows.map((row) => [row.sha256, row.size]));
}

export async function saveBlobs(db: Database, owner: string, blobs: readonly SealedBlob[], now: number): Promise<void> {
  for (const blob of blobs) {
    await db
      .insert(skillBlobs)
      .values({ owner, sha256: blob.sha256, body: blob.body, size: blob.size, createdAt: now })
      .onConflictDoUpdate({ target: [skillBlobs.owner, skillBlobs.sha256], set: { createdAt: now } });
  }
}

export async function skillNamed(db: Database, owner: string, name: string): Promise<SkillRecord | null> {
  const rows = await db.select().from(skills).where(and(eq(skills.owner, owner), eq(skills.name, name)));
  return rows[0] ?? null;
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

export async function agentLoads(db: Database, owner: string, ids: readonly string[], except: string): Promise<Map<string, AgentLoad>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ agent: skillAgents.agent, skills: sql<number>`count(*)::float8`, bytes: sql<number>`coalesce(sum(${skillRevisions.size}), 0)::float8` })
    .from(skillAgents)
    .innerJoin(skills, and(eq(skills.id, skillAgents.skill), eq(skills.owner, owner), ne(skills.id, except)))
    .leftJoin(skillRevisions, currentRevision)
    .where(inArray(skillAgents.agent, [...ids]))
    .groupBy(skillAgents.agent);
  return new Map(rows.map((row) => [row.agent, { skills: row.skills, bytes: row.bytes }]));
}

export async function insertSkill(db: Database, row: Omit<SkillRecord, 'revision'>): Promise<void> {
  await db.insert(skills).values({ ...row, revision: 0 });
}

export async function insertRevision(db: Database, input: RevisionInput): Promise<void> {
  const size = input.files.reduce((sum, file) => sum + file.size, 0);
  await db.insert(skillRevisions).values({ skill: input.skill, revision: input.revision, size, createdBy: input.by, createdAt: input.now });
  await db.insert(skillFiles).values(input.files.map((file) => ({ ...file, skill: input.skill, revision: input.revision })));
  await db.update(skills).set({ revision: input.revision, description: input.description, updatedAt: input.now }).where(eq(skills.id, input.skill));
}

export async function giveSkill(db: Database, skill: string, agent: string, by: string, now: number): Promise<void> {
  await db.insert(skillAgents).values({ skill, agent, createdBy: by, createdAt: now }).onConflictDoNothing();
}
