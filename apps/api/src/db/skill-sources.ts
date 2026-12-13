import { and, asc, count, eq, inArray, lte } from 'drizzle-orm';
import type { SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import type { Database } from './client.js';
import { skillSources, skills } from './schema.js';

export type SourceRecord = typeof skillSources.$inferSelect;
export type SourceStatus = SourceRecord['status'];

export interface SourceOutcome {
  status: SourceStatus;
  problem: string | null;
  syncedAt: number;
  nextAt: number;
  commit?: string;
  repositoryId?: number;
}

export async function listSourceRows(db: Database, owner: string): Promise<SourceRecord[]> {
  return db.select().from(skillSources).where(eq(skillSources.owner, owner)).orderBy(asc(skillSources.createdAt), asc(skillSources.id));
}

export async function sourceSkillCounts(db: Database, ids: readonly string[], among?: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const scope = and(inArray(skills.source, [...ids]), among === undefined ? undefined : inArray(skills.id, [...among]));
  const rows = await db.select({ source: skills.source, held: count() }).from(skills).where(scope).groupBy(skills.source);
  return new Map(rows.map((row) => [row.source ?? '', row.held]));
}

export async function sourceOf(db: Database, owner: string, id: string): Promise<SourceRecord | null> {
  const rows = await db.select().from(skillSources).where(and(eq(skillSources.owner, owner), eq(skillSources.id, id)));
  return rows[0] ?? null;
}

export async function insertSource(db: Database, row: Pick<SourceRecord, 'id' | 'owner' | 'repository' | 'ref' | 'folder' | 'token' | 'createdBy' | 'createdAt'>): Promise<void> {
  await db.insert(skillSources).values(row);
}

export async function changeSource(db: Database, id: string, change: Partial<Pick<SourceRecord, 'ref' | 'folder' | 'token' | 'commit' | 'status' | 'problem'>>): Promise<void> {
  await db.update(skillSources).set(change).where(eq(skillSources.id, id));
}

export async function claimSource(db: Database, owner: string, id: string, now: number, ms: number): Promise<SourceRecord | null> {
  const rows = await db
    .update(skillSources)
    .set({ claimedUntil: now + ms })
    .where(and(eq(skillSources.owner, owner), eq(skillSources.id, id), lte(skillSources.claimedUntil, now)))
    .returning();
  return rows[0] ?? null;
}

export async function claimDueSources(db: Database, now: number, ms: number, limit: number): Promise<SourceRecord[]> {
  const due = and(lte(skillSources.nextAt, now), lte(skillSources.claimedUntil, now));
  const oldest = db.select({ id: skillSources.id }).from(skillSources).where(due).orderBy(asc(skillSources.nextAt)).limit(limit);
  return db
    .update(skillSources)
    .set({ claimedUntil: now + ms })
    .where(and(inArray(skillSources.id, oldest), due))
    .returning();
}

export async function finishSource(db: Database, id: string, outcome: SourceOutcome): Promise<void> {
  await db
    .update(skillSources)
    .set({ ...outcome, claimedUntil: 0 })
    .where(eq(skillSources.id, id));
}

export async function releaseSource(db: Database, id: string): Promise<void> {
  await db.update(skillSources).set({ claimedUntil: 0 }).where(eq(skillSources.id, id));
}

export async function sourceSkillRows(db: Database, source: string): Promise<SkillRecord[]> {
  return db.select().from(skills).where(eq(skills.source, source));
}

export async function deleteSourceRow(db: Database, owner: string, id: string): Promise<boolean> {
  const gone = await db.delete(skillSources).where(and(eq(skillSources.owner, owner), eq(skillSources.id, id))).returning({ id: skillSources.id });
  return gone.length > 0;
}
