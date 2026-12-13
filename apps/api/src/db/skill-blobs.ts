import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { skillBlobs, skillFiles, skills } from './schema.js';

const named = sql`EXISTS (SELECT 1 FROM ${skillFiles} JOIN ${skills} ON ${skills.id} = ${skillFiles.skill} WHERE ${skills.owner} = ${skillBlobs.owner} AND ${skillFiles.sha256} = ${skillBlobs.sha256})`;

export async function touchBlob(db: Database, owner: string, sha256: string, now: number): Promise<void> {
  await db.update(skillBlobs).set({ createdAt: now }).where(and(eq(skillBlobs.owner, owner), eq(skillBlobs.sha256, sha256)));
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
