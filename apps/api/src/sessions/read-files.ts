import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { errMsg, log } from '@metro-labs/core/log';
import { sessionFilesAt, type SessionFileRow } from '@metro-labs/connectors/db/session-reads';
import { openChunk } from '@metro-labs/connectors/session-seal';
import { SESSION_CHUNK_BYTES as CHUNK_BYTES, chunkCount } from '@metro-labs/core/session-paths';
import type { Database } from '../db/client.js';
import { readChunkRanges, type ChunkRange } from '../db/agent-sessions.js';
import { READ_BYTES_MAX, readAsksOf, type ReadAsk } from './files.js';

interface Planned {
  ask: ReadAsk;
  row: SessionFileRow | null;
  to: number;
}

type FileAnswer = { path: string; missing: true } | { path: string; unreadable: true } | { path: string; size: number; deleted: boolean; chunks: { seq: number; data: string }[] };

const chunkBytes = (size: number, seq: number): number => Math.min(CHUNK_BYTES, size - seq * CHUNK_BYTES);

function lastChunk(row: SessionFileRow, from: number, budget: { bytes: number; taken: number }): number {
  const end = chunkCount(row.size);
  let to = from;
  while (to < end) {
    const bytes = chunkBytes(row.size, to);
    if (bytes > budget.bytes && budget.taken > 0) break;
    budget.bytes -= bytes;
    budget.taken += 1;
    to += 1;
  }
  return to;
}

function planOf(asks: ReadAsk[], rows: Map<string, SessionFileRow>): Planned[] {
  const plan: Planned[] = [];
  const budget = { bytes: READ_BYTES_MAX, taken: 0 };
  for (const ask of asks) {
    const row = rows.get(ask.path) ?? null;
    if (row === null || row.deletedAt !== null) {
      plan.push({ ask, row, to: ask.from });
      continue;
    }
    const to = lastChunk(row, ask.from, budget);
    if (to === ask.from && to < chunkCount(row.size)) break;
    plan.push({ ask, row, to });
    if (to < chunkCount(row.size)) break;
  }
  return plan;
}

function answerOf(key: Buffer, agent: string, planned: Planned, chunks: Map<string, { seq: number; body: string }[]>): FileAnswer {
  const { ask, row } = planned;
  if (row === null) return { path: ask.path, missing: true };
  if (row.deletedAt !== null) return { path: ask.path, size: 0, deleted: true, chunks: [] };
  try {
    const opened = (chunks.get(row.id) ?? []).map((chunk) => ({ seq: chunk.seq, data: openChunk(key, agent, row.id, chunk.seq, chunk.body).toString('base64') }));
    return { path: ask.path, size: row.size, deleted: false, chunks: opened };
  } catch (err) {
    log.warn({ err: errMsg(err), agent, session: row.id }, 'sessions: a chunk of a session file could not be opened, so the file was left out of the answer');
    return { path: ask.path, unreadable: true };
  }
}

export async function readSessionFiles(db: Database, key: Buffer, identity: AgentKeyRow, body: unknown): Promise<{ files: FileAnswer[] }> {
  const asks = readAsksOf(body);
  const found = await sessionFilesAt(db, identity.agent, asks.map((ask) => ask.path));
  const rows = new Map(found.filter((row) => row.owner === identity.owner).map((row) => [row.path, row]));
  const plan = planOf(asks, rows);
  const ranges: ChunkRange[] = plan.flatMap((p) => (p.row !== null && p.to > p.ask.from ? [{ id: p.row.id, from: p.ask.from, to: p.to }] : []));
  const chunks = new Map<string, { seq: number; body: string }[]>();
  for (const chunk of await readChunkRanges(db, ranges)) {
    const list = chunks.get(chunk.session) ?? [];
    list.push(chunk);
    chunks.set(chunk.session, list);
  }
  return { files: plan.map((p) => answerOf(key, identity.agent, p, chunks)) };
}
