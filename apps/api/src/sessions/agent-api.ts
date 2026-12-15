import type { IncomingMessage, ServerResponse } from 'node:http';
import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { agentFailure, signedRequest, type AgentRequestDeps } from '../agent-request.js';
import type { Database } from '../db/client.js';
import { chatOf } from '../db/chats.js';
import {
  addSessionFile,
  agentSessionTotals,
  changeSessionFile,
  chunkHashes,
  dropChunksFrom,
  dropSession,
  keepLedger,
  ledgerOf,
  readChunks,
  sessionFilesOf,
  type FileChange,
} from '../db/agent-sessions.js';
import { sessionFileAt, sessionFilesAt, type SessionFileRow } from '@metro-labs/connectors/db/session-reads';
import { openChunk, sealTitle } from '@metro-labs/connectors/session-seal';
import { firstTimeIn, lastTimeIn } from '@metro-labs/connectors/session-reading';
import {
  AGENT_BYTES_MAX,
  AGENT_FILES_MAX,
  FILES_PER_SAVE_MAX,
  fileSaveOf,
  ledgerOfBody,
  notSetUp,
  openLedger,
  pathsOf,
  readRangeOf,
  sealLedger,
  type FileSave,
} from './files.js';
import { putChunks } from './chunks.js';
import { readSessionFiles } from './read-files.js';
import { chunkCount, sessionIdOf } from '@metro-labs/core/session-paths';

const BODY_MAX = 6 * 1024 * 1024;

export interface AgentSessionsDeps extends AgentRequestDeps {
  db: () => Database;
  seal: () => Buffer | null;
  now: () => number;
  saves: (agent: string) => boolean;
}

class SessionsOff extends ApiError {
  readonly code = 'sessions_off';

  constructor() {
    super('Saving sessions is not switched on for this agent yet.', 409);
  }
}

export function sessionSavers(raw: string | undefined): (agent: string) => boolean {
  const listed = new Set((raw ?? '').split(',').map((id) => id.trim()).filter((id) => id !== ''));
  return (agent) => listed.has('*') || listed.has(agent);
}

function refuseOff(deps: AgentSessionsDeps, identity: AgentKeyRow): void {
  if (!deps.saves(identity.agent)) throw new SessionsOff();
}

interface Saving {
  db: Database;
  key: Buffer;
  identity: AgentKeyRow;
  now: number;
  totals: { bytes: number; files: number };
  chats: Map<string, ChatState>;
}

type ChatState = 'own' | 'other' | 'gone';

interface FileOutcome {
  path: string;
  size?: number;
  deleted?: true;
  refused?: string;
}

class Refused extends Error {}

function keyOf(deps: AgentSessionsDeps): Buffer {
  const key = deps.seal();
  if (key === null) throw notSetUp();
  return key;
}

async function chatState(s: Saving, chat: string): Promise<ChatState> {
  const known = s.chats.get(chat);
  if (known !== undefined) return known;
  const found = await chatOf(s.db, s.identity.owner, chat);
  const state: ChatState = found === null ? 'gone' : found.agent === s.identity.agent ? 'own' : 'other';
  s.chats.set(chat, state);
  return state;
}

async function newRow(s: Saving, row: Pick<SessionFileRow, 'session' | 'kind' | 'chat' | 'parent' | 'path'>): Promise<SessionFileRow> {
  if (s.totals.files >= AGENT_FILES_MAX) throw new Refused(`this agent already keeps ${String(AGENT_FILES_MAX)} session files`);
  s.totals.files += 1;
  return addSessionFile(s.db, { ...row, id: newId(), owner: s.identity.owner, agent: s.identity.agent, at: s.now });
}

async function parentOf(s: Saving, session: string): Promise<SessionFileRow> {
  const path = `${session}.jsonl`;
  const parent = (await sessionFileAt(s.db, s.identity.agent, path)) ?? (await newRow(s, { session, kind: 'other', chat: null, parent: null, path }));
  if (parent.owner !== s.identity.owner) throw new Refused('this session belongs to another organization');
  return parent;
}

async function rowFor(s: Saving, file: FileSave): Promise<SessionFileRow> {
  const kept = await sessionFileAt(s.db, s.identity.agent, file.at.path);
  if (kept !== null) return kept;
  if (file.at.kind === 'top') return newRow(s, { session: file.at.session, kind: file.kind ?? 'other', chat: file.chat, parent: null, path: file.at.path });
  const parent = await parentOf(s, file.at.session);
  return newRow(s, { session: file.at.session, kind: file.at.kind, chat: parent.chat, parent: parent.id, path: file.at.path });
}

function changeOf(s: Saving, row: SessionFileRow, file: FileSave): FileChange {
  const change: FileChange = { size: file.size, compactAt: file.compactAt, updatedAt: s.now };
  if (file.at.kind !== 'top') return change;
  if (file.kind !== null) Object.assign(change, { kind: file.kind, chat: file.chat });
  if (file.title !== undefined) change.title = file.title === null ? null : sealTitle(s.key, s.identity.agent, row.id, file.title);
  return { ...change, ...timesOf(file) };
}

function timesOf(file: FileSave): Pick<FileChange, 'startedAt' | 'lastAt'> {
  const head = file.chunks.find((chunk) => chunk.seq === 0);
  const tail = file.chunks.find((chunk) => chunk.seq === chunkCount(file.size) - 1);
  const startedAt = head === undefined ? null : firstTimeIn(head.data);
  const lastAt = tail === undefined ? null : lastTimeIn(tail.data);
  return { ...(startedAt === null ? {} : { startedAt }), ...(lastAt === null ? {} : { lastAt }) };
}

async function writeFile(s: Saving, row: SessionFileRow, file: FileSave): Promise<number> {
  return s.db.transaction(async (tx) => {
    const written = await putChunks(tx, { key: s.key, agent: s.identity.agent, row: row.id, now: s.now }, file.chunks);
    await dropChunksFrom(tx, row.id, chunkCount(file.size));
    await changeSessionFile(tx, row.id, changeOf(s, row, file));
    return written;
  });
}

async function chatGone(s: Saving, row: SessionFileRow, file: FileSave): Promise<boolean> {
  const chat = file.chat ?? row.chat;
  if (chat === null) return false;
  const state = await chatState(s, chat);
  if (state === 'other') throw new Refused('no such chat for this agent');
  if (state === 'own') return false;
  await dropSession(s.db, s.identity.agent, row.session, s.now);
  return true;
}

async function saveFile(s: Saving, file: FileSave): Promise<{ outcome: FileOutcome; written: number }> {
  const deleted = { outcome: { path: file.at.path, deleted: true as const }, written: 0 };
  if (file.chat !== null && (await chatState(s, file.chat)) === 'other') throw new Refused('no such chat for this agent');
  const row = await rowFor(s, file);
  if (row.owner !== s.identity.owner) throw new Refused('this file belongs to another organization');
  if (row.deletedAt !== null || (await chatGone(s, row, file))) return deleted;
  if (s.totals.bytes - row.size + file.size > AGENT_BYTES_MAX) throw new Refused('this agent already keeps 64 GiB of sessions');
  const written = await writeFile(s, row, file);
  s.totals.bytes += file.size - row.size;
  return { outcome: { path: file.at.path, size: file.size }, written };
}

async function saveOne(s: Saving, raw: unknown): Promise<{ outcome: FileOutcome; written: number }> {
  const path = isRecord(raw) && typeof raw.path === 'string' ? raw.path.slice(0, 300) : '';
  try {
    return await saveFile(s, fileSaveOf(raw));
  } catch (err) {
    if (err instanceof Refused || (err instanceof ApiError && err.status < 500)) return { outcome: { path, refused: err.message }, written: 0 };
    throw err;
  }
}

function reasonsOf(outcomes: FileOutcome[]): { reasons?: Record<string, number> } {
  const reasons: Record<string, number> = {};
  for (const o of outcomes) if (o.refused !== undefined) reasons[o.refused] = (reasons[o.refused] ?? 0) + 1;
  return Object.keys(reasons).length === 0 ? {} : { reasons };
}

async function saveFiles(deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown): Promise<{ files: FileOutcome[] }> {
  const files = isRecord(body) ? body.files : undefined;
  if (!Array.isArray(files) || files.length === 0 || files.length > FILES_PER_SAVE_MAX) throw new ApiError(`files must be a list of 1 to ${String(FILES_PER_SAVE_MAX)}`, 400);
  refuseOff(deps, identity);
  const db = deps.db();
  const s: Saving = { db, key: keyOf(deps), identity, now: deps.now(), totals: await agentSessionTotals(db, identity.agent), chats: new Map() };
  const outcomes: FileOutcome[] = [];
  let written = 0;
  for (const raw of files) {
    const done = await saveOne(s, raw);
    outcomes.push(done.outcome);
    written += done.written;
  }
  log.info({ agent: identity.agent, files: files.length, refused: outcomes.filter((o) => o.refused !== undefined).length, deleted: outcomes.filter((o) => o.deleted === true).length, chunks: written, ...reasonsOf(outcomes) }, 'sessions: session files saved');
  return { files: outcomes };
}

async function askedRows(db: Database, identity: AgentKeyRow, body: unknown): Promise<SessionFileRow[]> {
  const input = isRecord(body) ? body : {};
  const session = sessionIdOf(input.session);
  if (input.session !== undefined && session === null) throw new ApiError('session is not a session id', 400);
  const rows = session !== null ? await sessionFilesOf(db, identity.agent, session) : await sessionFilesAt(db, identity.agent, pathsOf(input.paths).map((at) => at.path));
  return rows.filter((row) => row.owner === identity.owner);
}

async function fileHashes(deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown): Promise<{ files: Record<string, unknown>[] }> {
  const db = deps.db();
  const rows = await askedRows(db, identity, body);
  const hashes = new Map<string, [number, string][]>();
  for (const hash of await chunkHashes(db, rows.filter((row) => row.deletedAt === null).map((row) => row.id))) {
    const list = hashes.get(hash.session) ?? [];
    list.push([hash.seq, hash.sha256]);
    hashes.set(hash.session, list);
  }
  return {
    files: rows.map((row) => ({
      path: row.path,
      kind: row.kind,
      chat: row.chat,
      size: row.size,
      compactAt: row.compactAt,
      deleted: row.deletedAt !== null,
      chunks: hashes.get(row.id) ?? [],
    })),
  };
}

async function readFile(deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const { path, from, count } = readRangeOf(body);
  const key = keyOf(deps);
  const db = deps.db();
  const row = await sessionFileAt(db, identity.agent, path);
  if (row?.owner !== identity.owner) throw new ApiError('no such session file for this agent', 404);
  if (row.deletedAt !== null) return { path, size: 0, deleted: true, chunks: [] };
  const chunks = (await readChunks(db, row.id, from, count)).map((chunk) => ({ seq: chunk.seq, data: openChunk(key, identity.agent, row.id, chunk.seq, chunk.body).toString('base64') }));
  return { path, size: row.size, deleted: false, chunks };
}

function readFiles(deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  return readSessionFiles(deps.db(), keyOf(deps), identity, body);
}

async function saveLedger(deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown): Promise<{ kept: true }> {
  const ledger = ledgerOfBody(body);
  refuseOff(deps, identity);
  await keepLedger(deps.db(), { agent: identity.agent, owner: identity.owner, ledger: sealLedger(keyOf(deps), identity.agent, ledger), updatedAt: deps.now() });
  return { kept: true };
}

async function readLedger(deps: AgentSessionsDeps, identity: AgentKeyRow): Promise<{ ledger: Record<string, unknown> | null; updatedAt: number | null }> {
  const key = keyOf(deps);
  const kept = await ledgerOf(deps.db(), identity.agent, identity.owner);
  return kept === null ? { ledger: null, updatedAt: null } : { ledger: openLedger(key, identity.agent, kept.ledger), updatedAt: kept.updatedAt };
}

const ROUTES: Record<string, (deps: AgentSessionsDeps, identity: AgentKeyRow, body: unknown) => Promise<Record<string, unknown>>> = {
  '/api/agents/sessions/save': saveFiles,
  '/api/agents/sessions/hashes': fileHashes,
  '/api/agents/sessions/read': readFile,
  '/api/agents/sessions/read-files': readFiles,
  '/api/agents/sessions/ledger': saveLedger,
  '/api/agents/sessions/ledger/read': readLedger,
};

export function handleAgentSessionsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentSessionsDeps): boolean {
  const route = ROUTES[(req.url ?? '').split('?')[0] ?? ''];
  if (route === undefined) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  signedRequest(req, deps, BODY_MAX)
    .then(({ identity, body }) => route(deps, identity, body))
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      if (err instanceof SessionsOff) sendJson(req, res, 409, { error: err.message, code: err.code });
      else agentFailure(req, res, err, 'agent-sessions');
    });
  return true;
}
