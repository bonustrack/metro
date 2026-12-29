import { desc, eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatReports } from './schema.js';

export type ReportRow = typeof chatReports.$inferSelect;

export async function insertReport(db: Database, row: ReportRow): Promise<boolean> {
  const made = await db.insert(chatReports).values(row).onConflictDoNothing().returning({ id: chatReports.id });
  return made.length > 0;
}

export const newestReports = (db: Database, max: number): Promise<ReportRow[]> => db.select().from(chatReports).orderBy(desc(chatReports.at), desc(chatReports.id)).limit(max);

export async function removeReport(db: Database, id: string): Promise<boolean> {
  const gone = await db.delete(chatReports).where(eq(chatReports.id, id)).returning({ id: chatReports.id });
  return gone.length > 0;
}
