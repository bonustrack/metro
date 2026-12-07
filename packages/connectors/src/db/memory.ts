import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { memoryImports, memoryNotes, memoryRevisions, type MemoryKind } from './memory-schema.js';
import { agents } from './schema.js';

export type NoteRecord = typeof memoryNotes.$inferSelect;
export type VersionRecord = typeof memoryRevisions.$inferSelect;
export type ImportRecord = typeof memoryImports.$inferSelect;

export interface MemorySpace {
  kind: 'agent' | 'store';
  id: string;
}

export const agentSpace = (id: string): MemorySpace => ({ kind: 'agent', id });

export const storeSpace = (id: string): MemorySpace => ({ kind: 'store', id });

export const spaceIdOf = (row: Pick<NoteRecord, 'agent' | 'store'>): string => row.agent ?? row.store ?? '';

export interface NoteRow extends NoteRecord {
  sha256: string | null;
}

export interface MemoryLoad {
  notes: number;
  bytes: number;
}

export interface HeldNoteRow extends NoteRow {
  content: string | null;
}

export interface MemoryStatus extends MemoryLoad {
  seq: number;
}

export interface HistoryLoad {
  versions: number;
  bytes: number;
}

export interface HistoryLimits {
  bytes: number;
  versions: number;
}

const VERSIONS_LISTED = 200;
const INSERT_BATCH = 200;
const NEXT_SEQ = sql<number>`nextval('memory_notes_seq')`;

const current = and(eq(memoryRevisions.note, memoryNotes.id), eq(memoryRevisions.revision, memoryNotes.revision));
const noteColumns = { ...getTableColumns(memoryNotes), sha256: memoryRevisions.sha256 };
const spaceColumn = (space: MemorySpace) => (space.kind === 'agent' ? memoryNotes.agent : memoryNotes.store);
const ofSpace = (owner: string, space: MemorySpace) => and(eq(memoryNotes.owner, owner), eq(spaceColumn(space), space.id));
const ofAgent = (owner: string, agent: string) => ofSpace(owner, agentSpace(agent));

const lockName = (space: MemorySpace): string => (space.kind === 'agent' ? `metro-memory:${space.id}` : `metro-memory-store:${space.id}`);

export async function lockMemory(db: Database, space: MemorySpace): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockName(space)}, 0))`);
}

export async function memoryAgent(db: Database, owner: string, agent: string): Promise<{ id: string; host: string | null } | null> {
  const rows = await db.select({ id: agents.id, host: agents.host }).from(agents).where(and(eq(agents.owner, owner), eq(agents.id, agent)));
  return rows[0] ?? null;
}

export async function notesOf(db: Database, owner: string, space: MemorySpace): Promise<NoteRow[]> {
  return db.select(noteColumns).from(memoryNotes).leftJoin(memoryRevisions, current).where(ofSpace(owner, space)).orderBy(asc(memoryNotes.seq));
}

export async function noteOf(db: Database, owner: string, space: MemorySpace, id: string): Promise<NoteRow | null> {
  const rows = await db.select(noteColumns).from(memoryNotes).leftJoin(memoryRevisions, current).where(and(ofSpace(owner, space), eq(memoryNotes.id, id)));
  return rows[0] ?? null;
}

export async function noteAt(db: Database, owner: string, space: MemorySpace, pathHash: string): Promise<NoteRow | null> {
  const rows = await db.select(noteColumns).from(memoryNotes).leftJoin(memoryRevisions, current).where(and(ofSpace(owner, space), eq(memoryNotes.pathHash, pathHash)));
  return rows[0] ?? null;
}

const heldColumns = { ...noteColumns, content: memoryRevisions.content };

export async function heldNoteAt(db: Database, owner: string, space: MemorySpace, pathHash: string): Promise<HeldNoteRow | null> {
  const rows = await db.select(heldColumns).from(memoryNotes).leftJoin(memoryRevisions, current).where(and(ofSpace(owner, space), eq(memoryNotes.pathHash, pathHash)));
  return rows[0] ?? null;
}

export async function heldNotesSince(db: Database, owner: string, space: MemorySpace, seq: number): Promise<HeldNoteRow[]> {
  return db.select(heldColumns).from(memoryNotes).leftJoin(memoryRevisions, current).where(and(ofSpace(owner, space), gt(memoryNotes.seq, seq))).orderBy(asc(memoryNotes.seq));
}

export async function memoryStatus(db: Database, owner: string, space: MemorySpace): Promise<MemoryStatus> {
  const rows = await db
    .select({
      seq: sql<number>`coalesce(max(${memoryNotes.seq}), 0)::float8`,
      notes: sql<number>`count(*) filter (where not ${memoryNotes.deleted})::float8`,
      bytes: sql<number>`coalesce(sum(${memoryNotes.size}) filter (where not ${memoryNotes.deleted}), 0)::float8`,
    })
    .from(memoryNotes)
    .where(ofSpace(owner, space));
  return rows[0] ?? { seq: 0, notes: 0, bytes: 0 };
}

export async function liveLoad(db: Database, owner: string, space: MemorySpace): Promise<MemoryLoad> {
  const rows = await db
    .select({ notes: sql<number>`count(*)::float8`, bytes: sql<number>`coalesce(sum(${memoryNotes.size}), 0)::float8` })
    .from(memoryNotes)
    .where(and(ofSpace(owner, space), eq(memoryNotes.deleted, false)));
  return rows[0] ?? { notes: 0, bytes: 0 };
}

export async function historyLoad(db: Database, owner: string, space: MemorySpace): Promise<HistoryLoad> {
  const rows = await db
    .select({ versions: sql<number>`count(*)::float8`, bytes: sql<number>`coalesce(sum(${memoryRevisions.size}), 0)::float8` })
    .from(memoryRevisions)
    .innerJoin(memoryNotes, eq(memoryNotes.id, memoryRevisions.note))
    .where(and(ofSpace(owner, space), sql`${memoryRevisions.revision} <> ${memoryNotes.revision}`));
  return rows[0] ?? { versions: 0, bytes: 0 };
}

export interface NewNote {
  id: string;
  owner: string;
  agent: string | null;
  store: string | null;
  pathHash: string;
  path: string;
}

export const spaceColumns = (space: MemorySpace): Pick<NewNote, 'agent' | 'store'> => (space.kind === 'agent' ? { agent: space.id, store: null } : { agent: null, store: space.id });

export interface NoteChange {
  revision: number;
  size: number;
  deleted: boolean;
  updatedAt: number;
  updatedBy: string | null;
  updatedKind: MemoryKind;
  pathHash?: string;
  path?: string;
}

export async function insertNote(db: Database, note: NewNote, change: NoteChange): Promise<void> {
  await db.insert(memoryNotes).values({ ...note, ...change, seq: NEXT_SEQ });
}

export async function updateNote(db: Database, id: string, change: NoteChange): Promise<void> {
  await db.update(memoryNotes).set({ ...change, seq: NEXT_SEQ }).where(eq(memoryNotes.id, id));
}

export async function insertVersion(db: Database, version: VersionRecord): Promise<void> {
  await db.insert(memoryRevisions).values(version);
}

export async function versionsOf(db: Database, note: string): Promise<VersionRecord[]> {
  return db.select().from(memoryRevisions).where(eq(memoryRevisions.note, note)).orderBy(desc(memoryRevisions.revision)).limit(VERSIONS_LISTED);
}

export async function versionOf(db: Database, note: string, revision: number): Promise<VersionRecord | null> {
  const rows = await db.select().from(memoryRevisions).where(and(eq(memoryRevisions.note, note), eq(memoryRevisions.revision, revision)));
  return rows[0] ?? null;
}

const inSpaceSql = (space: MemorySpace): SQL => (space.kind === 'agent' ? sql`n.agent = ${space.id}` : sql`n.store = ${space.id}`);

export async function pruneHistory(db: Database, space: MemorySpace, limits: HistoryLimits): Promise<number> {
  const old = sql`
    SELECT x.note, x.revision,
      sum(x.size) OVER (ORDER BY x.replaced_at DESC, x.revision DESC, x.note DESC ROWS UNBOUNDED PRECEDING) AS kept_bytes,
      row_number() OVER (ORDER BY x.replaced_at DESC, x.revision DESC, x.note DESC) AS kept_versions
    FROM (
      SELECT v.note, v.revision, v.size, n.revision AS current, lead(v.created_at) OVER (PARTITION BY v.note ORDER BY v.revision) AS replaced_at
      FROM memory_revisions v JOIN memory_notes n ON n.id = v.note
      WHERE ${inSpaceSql(space)}
    ) x
    WHERE x.revision <> x.current`;
  const dropped = await db.execute(sql`
    DELETE FROM memory_revisions r USING (${old}) o
    WHERE r.note = o.note AND r.revision = o.revision AND (o.kept_bytes > ${limits.bytes} OR o.kept_versions > ${limits.versions})
    RETURNING r.note`);
  await db.execute(sql`
    DELETE FROM memory_notes n WHERE ${inSpaceSql(space)} AND n.deleted
      AND NOT EXISTS (SELECT 1 FROM memory_revisions v WHERE v.note = n.id AND v.revision <> n.revision)`);
  return countOf(dropped);
}

function countOf(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  const rows = typeof result === 'object' && result !== null && 'rows' in result ? result.rows : undefined;
  return Array.isArray(rows) ? rows.length : 0;
}

export async function importOf(db: Database, owner: string, agent: string): Promise<ImportRecord | null> {
  const rows = await db.select().from(memoryImports).where(and(eq(memoryImports.owner, owner), eq(memoryImports.agent, agent)));
  return rows[0] ?? null;
}

export async function memorySetUp(db: Database, owner: string, agent: string): Promise<boolean> {
  if ((await importOf(db, owner, agent)) !== null) return true;
  return (await memoryAgent(db, owner, agent))?.host === null;
}

export async function insertImport(db: Database, row: ImportRecord): Promise<void> {
  await db.insert(memoryImports).values(row);
}

export async function currentContents(db: Database, owner: string, agent: string, ids: readonly string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ note: memoryNotes.id, content: memoryRevisions.content })
    .from(memoryNotes)
    .innerJoin(memoryRevisions, current)
    .where(and(ofAgent(owner, agent), inArray(memoryNotes.id, [...ids])));
  return new Map(rows.map((row) => [row.note, row.content]));
}

export interface ImportedNote {
  note: NewNote;
  version: VersionRecord;
}

export async function insertImported(db: Database, rows: readonly ImportedNote[], change: Omit<NoteChange, 'revision' | 'size' | 'deleted'>): Promise<void> {
  for (let at = 0; at < rows.length; at += INSERT_BATCH) {
    const batch = rows.slice(at, at + INSERT_BATCH);
    await db.insert(memoryNotes).values(batch.map((row) => ({ ...row.note, ...change, revision: 1, size: row.version.size, deleted: false, seq: NEXT_SEQ })));
    await db.insert(memoryRevisions).values(batch.map((row) => row.version));
  }
}

export interface HeldMemory {
  notes: { id: string; owner: string; path: string }[];
  versions: { note: string; revision: number; content: string }[];
  imported: { owner: string; answer: string } | null;
}

export async function heldMemory(db: Database, agent: string): Promise<HeldMemory> {
  const notes = await db.select({ id: memoryNotes.id, owner: memoryNotes.owner, path: memoryNotes.path }).from(memoryNotes).where(eq(memoryNotes.agent, agent));
  const rows = await db
    .select({ note: memoryRevisions.note, revision: memoryRevisions.revision, content: memoryRevisions.content })
    .from(memoryRevisions)
    .innerJoin(memoryNotes, eq(memoryNotes.id, memoryRevisions.note))
    .where(and(eq(memoryNotes.agent, agent), isNotNull(memoryRevisions.content)));
  const versions = rows.flatMap((row) => (row.content === null ? [] : [{ note: row.note, revision: row.revision, content: row.content }]));
  const imported = await db.select({ owner: memoryImports.owner, answer: memoryImports.answer }).from(memoryImports).where(eq(memoryImports.agent, agent));
  return { notes, versions, imported: imported[0] ?? null };
}

export interface ResealedNote {
  id: string;
  owner: string;
  path: string;
  pathHash: string;
}

export async function rewriteNotes(db: Database, rows: readonly ResealedNote[]): Promise<void> {
  for (let at = 0; at < rows.length; at += INSERT_BATCH) {
    const values = sql.join(rows.slice(at, at + INSERT_BATCH).map((row) => sql`(${row.id}, ${row.owner}, ${row.path}, ${row.pathHash})`), sql`, `);
    await db.execute(sql`UPDATE memory_notes AS n SET owner = v.owner, path = v.path, path_hash = v.path_hash FROM (VALUES ${values}) AS v(id, owner, path, path_hash) WHERE n.id = v.id AND n.agent IS NOT NULL`);
  }
}

export async function rewriteContents(db: Database, rows: readonly { note: string; revision: number; content: string }[]): Promise<void> {
  for (let at = 0; at < rows.length; at += INSERT_BATCH) {
    const values = sql.join(rows.slice(at, at + INSERT_BATCH).map((row) => sql`(${row.note}, ${row.revision}::integer, ${row.content})`), sql`, `);
    await db.execute(sql`UPDATE memory_revisions AS r SET content = v.content FROM (VALUES ${values}) AS v(note, revision, content) WHERE r.note = v.note AND r.revision = v.revision`);
  }
}

export async function rewriteImport(db: Database, agent: string, owner: string, answer: string): Promise<void> {
  await db.update(memoryImports).set({ owner, answer }).where(eq(memoryImports.agent, agent));
}
