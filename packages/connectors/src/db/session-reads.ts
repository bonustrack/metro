import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from './database.js';
import { agentSessions, sessionChunks, type SessionKind } from './session-schema.js';

export interface SessionFileRow {
  id: string;
  owner: string;
  agent: string;
  session: string;
  kind: SessionKind;
  chat: string | null;
  parent: string | null;
  path: string;
  size: number;
  compactAt: number | null;
  deletedAt: number | null;
}

export interface ChunkRow {
  seq: number;
  bytes: number;
  body: string;
}

export interface ActiveSession {
  id: string;
  session: string;
  kind: SessionKind;
  title: string | null;
  size: number;
  startedAt: number | null;
  lastAt: number;
}

export const fileColumns = {
  id: agentSessions.id,
  owner: agentSessions.owner,
  agent: agentSessions.agent,
  session: agentSessions.session,
  kind: agentSessions.kind,
  chat: agentSessions.chat,
  parent: agentSessions.parent,
  path: agentSessions.path,
  size: agentSessions.size,
  compactAt: agentSessions.compactAt,
  deletedAt: agentSessions.deletedAt,
};

export async function sessionFilesAt(db: Database, agent: string, paths: readonly string[]): Promise<SessionFileRow[]> {
  if (paths.length === 0) return [];
  return db.select(fileColumns).from(agentSessions).where(and(eq(agentSessions.agent, agent), inArray(agentSessions.path, [...paths])));
}

export async function sessionFileAt(db: Database, agent: string, path: string): Promise<SessionFileRow | null> {
  return (await sessionFilesAt(db, agent, [path]))[0] ?? null;
}

export async function readChunksUpTo(db: Database, id: string, from: number, to: number): Promise<ChunkRow[]> {
  return db
    .select({ seq: sessionChunks.seq, bytes: sessionChunks.bytes, body: sessionChunks.body })
    .from(sessionChunks)
    .where(and(eq(sessionChunks.session, id), gte(sessionChunks.seq, from), lte(sessionChunks.seq, to)))
    .orderBy(asc(sessionChunks.seq));
}

const lastActivity = sql<number>`coalesce(${agentSessions.lastAt}, ${agentSessions.updatedAt})`.mapWith(Number);

export async function activeSessions(db: Database, owner: string, agent: string, since: number, limit: number): Promise<ActiveSession[]> {
  return db
    .select({ id: agentSessions.id, session: agentSessions.session, kind: agentSessions.kind, title: agentSessions.title, size: agentSessions.size, startedAt: agentSessions.startedAt, lastAt: lastActivity })
    .from(agentSessions)
    .where(and(eq(agentSessions.agent, agent), eq(agentSessions.owner, owner), isNull(agentSessions.parent), isNull(agentSessions.deletedAt), sql`${agentSessions.size} > 0`, gte(lastActivity, since)))
    .orderBy(desc(lastActivity), asc(agentSessions.id))
    .limit(limit);
}
