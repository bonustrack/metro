import { and, eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { agents, skillImports } from './schema.js';

export interface ImportAgent {
  id: string;
  slug: string | null;
  host: string | null;
}

export async function importAgentOf(db: Database, owner: string, agent: string): Promise<ImportAgent | null> {
  const rows = await db.select({ id: agents.id, slug: agents.slug, host: agents.host }).from(agents).where(and(eq(agents.owner, owner), eq(agents.id, agent)));
  return rows[0] ?? null;
}

export async function keptImport(db: Database, agent: string): Promise<string | null> {
  const rows = await db.select({ answer: skillImports.answer }).from(skillImports).where(eq(skillImports.agent, agent));
  return rows[0]?.answer ?? null;
}

export async function keepImport(db: Database, agent: string, answer: string, now: number): Promise<string> {
  await db.insert(skillImports).values({ agent, answer, createdAt: now }).onConflictDoNothing();
  return (await keptImport(db, agent)) ?? answer;
}
