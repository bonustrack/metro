import type { IncomingMessage, ServerResponse } from 'node:http';
import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK_BYTES, chunkCount, compactBoundaryIn } from '@metro-labs/core/session-paths';
import { firstLineIsJson, promptTitle } from '@metro-labs/core/transcript';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { readChunksUpTo, sessionFileAt, type SessionFileRow } from '@metro-labs/connectors/db/session-reads';
import { firstTimeIn, lastTimeIn, type ChunkAt } from '@metro-labs/connectors/session-reading';
import { openChunk, sealTitle } from '@metro-labs/connectors/session-seal';
import type { Database } from '../db/client.js';
import { addSessionFile, agentSessionTotals, changeSessionFile, dropChunksFrom, storedChunks } from '../db/agent-sessions.js';
import { putChunks } from './chunks.js';
import { AGENT_BYTES_MAX, AGENT_FILES_MAX, chunksOf, titleOf, type SentChunk } from './files.js';
import { callerFrom, keyOf, ownAgent, type SessionPagesDeps } from './page-api.js';

const PATH = /^\/api\/agents\/([A-Za-z0-9_-]{11})\/sessions\/([A-Za-z0-9-]{8,64})\/import$/;
export const IMPORT_BYTES_MAX = 512 * 1024 * 1024;
const BODY_MAX = 6 * 1024 * 1024;
const SCAN_BATCH = 16;
const DELETED = 'This session was deleted in Metro, so an import does not bring it back.';
const IN_USE = "This session is the agent's own conversation or a chat's, so an import does not replace it.";

interface Piece {
  chunks: SentChunk[];
  size: number | null;
}

interface Target {
  db: Database;
  key: Buffer;
  agent: string;
  owner: string;
  session: string;
  now: number;
}

const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= IMPORT_BYTES_MAX;

function checkedHead(piece: Piece): Piece {
  const head = piece.chunks.find((chunk) => chunk.seq === 0);
  if (head !== undefined && !firstLineIsJson(head.data.toString('utf8'))) throw new ApiError('A session file is JSON lines, one Claude Code entry per line.', 400);
  return piece;
}

function pieceOf(body: unknown): Piece {
  const input = isRecord(body) ? body : {};
  if (input.size === undefined) return checkedHead({ chunks: chunksOf(input.chunks, IMPORT_BYTES_MAX), size: null });
  if (!isSize(input.size)) throw new ApiError('size must be 1 byte to 512 MiB', 400);
  return checkedHead({ chunks: chunksOf(input.chunks, input.size), size: input.size });
}

function skippedWhy(row: SessionFileRow, owner: string): string | null {
  if (row.deletedAt !== null) return DELETED;
  return row.owner === owner && row.kind === 'other' && row.parent === null ? null : IN_USE;
}

async function rowOf(t: Target): Promise<SessionFileRow> {
  const kept = await sessionFileAt(t.db, t.agent, `${t.session}.jsonl`);
  if (kept !== null) return kept;
  if ((await agentSessionTotals(t.db, t.agent)).files >= AGENT_FILES_MAX) throw new ApiError(`This agent already keeps ${String(AGENT_FILES_MAX)} session files.`, 413);
  return addSessionFile(t.db, { id: newId(), owner: t.owner, agent: t.agent, session: t.session, kind: 'other', chat: null, parent: null, path: `${t.session}.jsonl`, at: t.now });
}

const readerOf = (tx: Database, t: Target, row: string): ChunkAt => async (from, to) =>
  (await readChunksUpTo(tx, row, from, to)).map((chunk) => openChunk(t.key, t.agent, row, chunk.seq, chunk.body));

async function lastBoundary(read: ChunkAt, count: number): Promise<number | null> {
  let atStart: number | null = null;
  for (let to = count - 1; to >= 0; to -= SCAN_BATCH) {
    const from = Math.max(0, to - SCAN_BATCH + 1);
    const chunks = await read(from, to);
    for (let i = chunks.length - 1; i >= 0; i -= 1) {
      const found = compactBoundaryIn(chunks[i] ?? Buffer.alloc(0), (from + i) * CHUNK_BYTES, true);
      if (found !== null && found > 0) return found;
      if (found === 0) atStart = 0;
    }
  }
  return atStart;
}

async function settle(tx: Database, t: Target, row: SessionFileRow, size: number): Promise<void> {
  const totals = await agentSessionTotals(tx, t.agent);
  if (totals.bytes - row.size + size > AGENT_BYTES_MAX) throw new ApiError('This agent already keeps 64 GiB of sessions.', 413);
  const count = chunkCount(size);
  await dropChunksFrom(tx, row.id, count);
  const stored = await storedChunks(tx, row.id);
  if (stored.count !== count || stored.bytes !== size) throw new ApiError('Some pieces of this session have not reached Metro yet. Send them, then the last piece again.', 409);
  const read = readerOf(tx, t, row.id);
  const head = (await read(0, 0))[0] ?? Buffer.alloc(0);
  const tail = (await read(count - 1, count - 1))[0] ?? Buffer.alloc(0);
  const title = titleOf(promptTitle(head.toString('utf8'))) ?? null;
  await changeSessionFile(tx, row.id, {
    size,
    compactAt: await lastBoundary(read, count),
    updatedAt: t.now,
    kind: 'other',
    chat: null,
    title: title === null ? null : sealTitle(t.key, t.agent, row.id, title),
    startedAt: firstTimeIn(head),
    lastAt: lastTimeIn(tail),
  });
}

async function targetOf(req: IncomingMessage, deps: SessionPagesDeps, rawAgent: string, session: string): Promise<Target> {
  const caller = await callerFrom(req, deps.keys);
  if (!caller.admin) throw new ApiError('Only an admin of the organization can import a session.', 403);
  const db = deps.db();
  const agent = await ownAgent(db, caller, rawAgent);
  if (!deps.saves(agent)) throw new ApiError('Saving sessions is not switched on for this agent yet.', 409);
  return { db, key: keyOf(deps), agent, owner: caller.owner, session, now: deps.now() };
}

async function importPiece(req: IncomingMessage, deps: SessionPagesDeps, [rawAgent = '', session = '']: string[]): Promise<Record<string, unknown>> {
  const t = await targetOf(req, deps, rawAgent, session);
  const piece = pieceOf(await readJsonBody(req, BODY_MAX));
  const row = await rowOf(t);
  const skipped = skippedWhy(row, t.owner);
  if (skipped !== null) return { session, skipped };
  const { size } = piece;
  await t.db.transaction(async (tx) => {
    await putChunks(tx, { key: t.key, agent: t.agent, row: row.id, now: t.now }, piece.chunks);
    if (size !== null) await settle(tx, t, row, size);
  });
  if (size === null) return { session, received: piece.chunks.length };
  log.info({ agent: t.agent, size, chunks: chunkCount(size) }, 'sessions: a session was imported');
  return { session, size };
}

export function handleSessionImportRequest(req: IncomingMessage, res: ServerResponse, deps: SessionPagesDeps): boolean {
  const match = PATH.exec((req.url ?? '').split('?')[0] ?? '');
  if (match === null) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  importPiece(req, deps, match.slice(1))
    .then((body) => {
      sendJson(req, res, 200, body);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'sessions');
    });
  return true;
}
