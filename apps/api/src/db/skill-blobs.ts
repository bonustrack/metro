import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { skillBlobs, skillFiles, skills } from './schema.js';

export interface SealedBlob {
  sha256: string;
  size: number;
  body: string;
}

const named = sql`EXISTS (SELECT 1 FROM ${skillFiles} JOIN ${skills} ON ${skills.id} = ${skillFiles.skill} WHERE ${skills.owner} = ${skillBlobs.owner} AND ${skillFiles.sha256} = ${skillBlobs.sha256})`;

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

export async function touchBlob(db: Database, owner: string, sha256: string, now: number): Promise<void> {
  await db.update(skillBlobs).set({ createdAt: now }).where(and(eq(skillBlobs.owner, owner), eq(skillBlobs.sha256, sha256)));
}

export async function blobBody(db: Database, owner: string, sha256: string): Promise<string | null> {
  const rows = await db.select({ body: skillBlobs.body }).from(skillBlobs).where(and(eq(skillBlobs.owner, owner), eq(skillBlobs.sha256, sha256)));
  return rows[0]?.body ?? null;
}

export async function dropUnnamedBlobs(db: Database, owner: string, shas: readonly string[]): Promise<number> {
  if (shas.length === 0) return 0;
  const gone = await db
    .delete(skillBlobs)
    .where(and(eq(skillBlobs.owner, owner), inArray(skillBlobs.sha256, [...new Set(shas)]), sql`NOT ${named}`))
    .returning({ sha256: skillBlobs.sha256 });
  return gone.length;
}

export async function sweepOwners(db: Database, before: number): Promise<string[]> {
  const rows = await db
    .selectDistinct({ owner: skillBlobs.owner })
    .from(skillBlobs)
    .where(and(lt(skillBlobs.createdAt, before), sql`NOT ${named}`));
  return rows.map((row) => row.owner);
}

export async function sweepBlobs(db: Database, owner: string, before: number): Promise<number> {
  const gone = await db
    .delete(skillBlobs)
    .where(and(eq(skillBlobs.owner, owner), lt(skillBlobs.createdAt, before), sql`NOT ${named}`))
    .returning({ sha256: skillBlobs.sha256 });
  return gone.length;
}
