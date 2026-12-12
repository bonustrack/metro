import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { agentLedgers, agentSessions, agents, chats, sessionChunks, type SessionKind } from './schema.js';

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

export interface ChunkHash {
  session: string;
  seq: number;
  sha256: string;
}

export interface ChunkRow {
  seq: number;
  bytes: number;
  body: string;
}

export interface NewChunk {
  session: string;
  seq: number;
  start: number;
  bytes: number;
  sha256: string;
  body: string;
  at: number;
}

export interface FileChange {
  size: number;
  compactAt: number | null;
  updatedAt: number;
  startedAt?: number;
  lastAt?: number;
  kind?: SessionKind;
  chat?: string | null;
  title?: string | null;
}

const fileColumns = {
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

export async function sessionFilesOf(db: Database, agent: string, session: string): Promise<SessionFileRow[]> {
  return db.select(fileColumns).from(agentSessions).where(and(eq(agentSessions.agent, agent), eq(agentSessions.session, session))).orderBy(asc(agentSessions.path));
}

export async function sessionFileAt(db: Database, agent: string, path: string): Promise<SessionFileRow | null> {
  return (await sessionFilesAt(db, agent, [path]))[0] ?? null;
}

export async function addSessionFile(db: Database, row: Omit<SessionFileRow, 'size' | 'compactAt' | 'deletedAt'> & { at: number }): Promise<SessionFileRow> {
  await db
    .insert(agentSessions)
    .values({ id: row.id, owner: row.owner, agent: row.agent, session: row.session, kind: row.kind, chat: row.chat, parent: row.parent, path: row.path, createdAt: row.at, updatedAt: row.at })
    .onConflictDoNothing({ target: [agentSessions.agent, agentSessions.path] });
  const kept = await sessionFileAt(db, row.agent, row.path);
  if (kept === null) throw new Error('a session file row could not be kept');
  return kept;
}

export async function changeSessionFile(db: Database, id: string, change: FileChange): Promise<void> {
  await db.update(agentSessions).set(change).where(eq(agentSessions.id, id));
  if (change.chat !== undefined) await db.update(agentSessions).set({ chat: change.chat }).where(eq(agentSessions.parent, id));
}

export async function chunkHashes(db: Database, ids: readonly string[]): Promise<ChunkHash[]> {
  if (ids.length === 0) return [];
  return db
    .select({ session: sessionChunks.session, seq: sessionChunks.seq, sha256: sessionChunks.sha256 })
    .from(sessionChunks)
    .where(inArray(sessionChunks.session, [...ids]))
    .orderBy(asc(sessionChunks.session), asc(sessionChunks.seq));
}

export async function putChunk(db: Database, chunk: NewChunk): Promise<void> {
  await db
    .insert(sessionChunks)
    .values(chunk)
    .onConflictDoUpdate({ target: [sessionChunks.session, sessionChunks.seq], set: { start: chunk.start, bytes: chunk.bytes, sha256: chunk.sha256, body: chunk.body, at: chunk.at } });
}

export async function dropChunksFrom(db: Database, id: string, seq: number): Promise<void> {
  await db.delete(sessionChunks).where(and(eq(sessionChunks.session, id), gte(sessionChunks.seq, seq)));
}

export async function readChunks(db: Database, id: string, from: number, count: number): Promise<ChunkRow[]> {
  return db
    .select({ seq: sessionChunks.seq, bytes: sessionChunks.bytes, body: sessionChunks.body })
    .from(sessionChunks)
    .where(and(eq(sessionChunks.session, id), gte(sessionChunks.seq, from)))
    .orderBy(asc(sessionChunks.seq))
    .limit(count);
}

export async function agentSessionTotals(db: Database, agent: string): Promise<{ bytes: number; files: number }> {
  const rows = await db
    .select({ bytes: sql<string>`coalesce(sum(${agentSessions.size}), 0)`, files: sql<string>`count(*)` })
    .from(agentSessions)
    .where(and(eq(agentSessions.agent, agent), isNull(agentSessions.deletedAt)));
  return { bytes: Number(rows[0]?.bytes ?? 0), files: Number(rows[0]?.files ?? 0) };
}

export async function ledgerOf(db: Database, agent: string, owner: string): Promise<{ ledger: string; updatedAt: number } | null> {
  const rows = await db
    .select({ ledger: agentLedgers.ledger, updatedAt: agentLedgers.updatedAt })
    .from(agentLedgers)
    .where(and(eq(agentLedgers.agent, agent), eq(agentLedgers.owner, owner)))
    .limit(1);
  return rows[0] ?? null;
}

export async function keepLedger(db: Database, row: { agent: string; owner: string; ledger: string; updatedAt: number }): Promise<void> {
  await db.insert(agentLedgers).values(row).onConflictDoUpdate({ target: agentLedgers.agent, set: { owner: row.owner, ledger: row.ledger, updatedAt: row.updatedAt } });
}

export async function chatSessionOf(db: Database, chat: string): Promise<string | null> {
  const rows = await db.select({ session: chats.session }).from(chats).where(eq(chats.id, chat)).limit(1);
  return rows[0]?.session ?? null;
}

export async function setChatSession(db: Database, chat: string, session: string | null): Promise<void> {
  await db.update(chats).set({ session }).where(eq(chats.id, chat));
}

export async function dropChatSessions(db: Database, chat: string, now: number): Promise<number> {
  const rows = await db.select({ id: agentSessions.id }).from(agentSessions).where(and(eq(agentSessions.chat, chat), isNull(agentSessions.deletedAt)));
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return 0;
  await db.delete(sessionChunks).where(inArray(sessionChunks.session, ids));
  await db.update(agentSessions).set({ size: 0, compactAt: null, title: null, deletedAt: now, updatedAt: now }).where(inArray(agentSessions.id, ids));
  return ids.length;
}

export async function carryAgentSessions(tx: Database, agent: string, to: string): Promise<void> {
  await tx.delete(agentSessions).where(and(eq(agentSessions.agent, agent), isNotNull(agentSessions.chat)));
  await tx.update(agentSessions).set({ owner: to }).where(eq(agentSessions.agent, agent));
  await tx.update(agentLedgers).set({ owner: to }).where(eq(agentLedgers.agent, agent));
}

export interface ListedSession {
  id: string;
  session: string;
  kind: SessionKind;
  title: string | null;
  size: number;
  startedAt: number | null;
  lastAt: number | null;
  updatedAt: number;
}

const TOP_KINDS: SessionKind[] = ['main', 'other'];

export async function agentInOrganization(db: Database, owner: string, agent: string): Promise<boolean> {
  const rows = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, agent), eq(agents.owner, owner))).limit(1);
  return rows.length > 0;
}

export async function listedSessions(db: Database, owner: string, agent: string): Promise<ListedSession[]> {
  return db
    .select({ id: agentSessions.id, session: agentSessions.session, kind: agentSessions.kind, title: agentSessions.title, size: agentSessions.size, startedAt: agentSessions.startedAt, lastAt: agentSessions.lastAt, updatedAt: agentSessions.updatedAt })
    .from(agentSessions)
    .where(and(eq(agentSessions.agent, agent), eq(agentSessions.owner, owner), inArray(agentSessions.kind, TOP_KINDS), isNull(agentSessions.deletedAt), isNull(agentSessions.parent)))
    .orderBy(desc(sql`coalesce(${agentSessions.lastAt}, ${agentSessions.updatedAt})`), asc(agentSessions.id));
}

export async function readChunksUpTo(db: Database, id: string, from: number, to: number): Promise<ChunkRow[]> {
  return db
    .select({ seq: sessionChunks.seq, bytes: sessionChunks.bytes, body: sessionChunks.body })
    .from(sessionChunks)
    .where(and(eq(sessionChunks.session, id), gte(sessionChunks.seq, from), lte(sessionChunks.seq, to)))
    .orderBy(asc(sessionChunks.seq));
}

export async function untimedSessions(db: Database, limit: number): Promise<(SessionFileRow & { updatedAt: number })[]> {
  return db
    .select({ ...fileColumns, updatedAt: agentSessions.updatedAt })
    .from(agentSessions)
    .where(and(isNull(agentSessions.parent), isNull(agentSessions.lastAt), isNull(agentSessions.deletedAt), sql`${agentSessions.size} > 0`))
    .orderBy(desc(agentSessions.updatedAt))
    .limit(limit);
}

export async function setSessionTimes(db: Database, id: string, startedAt: number | null, lastAt: number): Promise<void> {
  await db.update(agentSessions).set({ startedAt, lastAt }).where(eq(agentSessions.id, id));
}

export async function dropSession(db: Database, agent: string, session: string, now: number): Promise<number> {
  const rows = await db.select({ id: agentSessions.id }).from(agentSessions).where(and(eq(agentSessions.agent, agent), eq(agentSessions.session, session), isNull(agentSessions.deletedAt)));
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return 0;
  await db.delete(sessionChunks).where(inArray(sessionChunks.session, ids));
  await db.update(agentSessions).set({ size: 0, compactAt: null, title: null, deletedAt: now, updatedAt: now }).where(inArray(agentSessions.id, ids));
  return ids.length;
}

export async function workersOf(db: Database, parent: string): Promise<SessionFileRow[]> {
  return db.select(fileColumns).from(agentSessions).where(and(eq(agentSessions.parent, parent), eq(agentSessions.kind, 'worker'), isNull(agentSessions.deletedAt)));
}
