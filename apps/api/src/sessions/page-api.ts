import { chatWorkerSteps } from '../chats/worker-views.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WORKER_ID_RE } from '@metro-labs/core/chat';
import { workerParts } from '@metro-labs/core/chat-worker';
import { parseId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import { chunkCount, sessionIdOf } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { readChunksUpTo, sessionFileAt, type SessionFileRow } from '@metro-labs/connectors/db/session-reads';
import { tailLines, toolCallIn, transcriptBefore, type ChunkAt } from '@metro-labs/connectors/session-reading';
import { openChunk, openTitle } from '@metro-labs/connectors/session-seal';
import { callerOf, ID } from '../server-route.js';
import type { Database } from '../db/client.js';
import { reachIn } from '../db/chat-seats.js';
import { chatOf, type ChatRow } from '../db/chats.js';
import { memberAccess } from '../chats/model.js';
import { agentInOrganization, chatSessionOf, dropSession, listedSessions, storedChunks, workersOf } from '../db/agent-sessions.js';
import { notSetUp } from './files.js';

const SESSION = '([A-Za-z0-9-]{8,64})';
const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const RAW_BATCH = 16;

export interface SessionPagesDeps {
  keys: KeySource;
  db: () => Database;
  seal: () => Buffer | null;
  now: () => number;
}

export interface Caller {
  userId: string;
  admin: boolean;
  owner: string;
}

interface Opened {
  db: Database;
  key: Buffer;
  agent: string;
  row: SessionFileRow;
}

const noSession = (): ApiError => new ApiError('no such session', 404);
const adminsOnly = (): ApiError => new ApiError("Only an admin of the organization can read this agent's sessions.", 403);

export function keyOf(deps: SessionPagesDeps): Buffer {
  const key = deps.seal();
  if (key === null) throw notSetUp();
  return key;
}

export async function ownAgent(db: Database, caller: Caller, raw: string): Promise<string> {
  const agent = parseId(raw);
  if (agent === null || !(await agentInOrganization(db, caller.owner, agent))) throw new ApiError('no such agent', 404);
  return agent;
}

const mayReadChat = async (db: Database, caller: Caller, chat: ChatRow): Promise<boolean> =>
  caller.admin || memberAccess(chat, caller.userId, await reachIn(db, chat.owner, chat.id, caller.userId)) !== null;

async function mayRead(db: Database, caller: Caller, row: SessionFileRow): Promise<boolean> {
  if (caller.admin) return true;
  if (row.chat === null) return false;
  const chat = await chatOf(db, caller.owner, row.chat);
  return chat !== null && (await mayReadChat(db, caller, chat));
}

async function opened(deps: SessionPagesDeps, caller: Caller, rawAgent: string, rawSession: string, path?: (session: string) => string): Promise<Opened> {
  const db = deps.db();
  const agent = await ownAgent(db, caller, rawAgent);
  const session = sessionIdOf(rawSession);
  if (session === null) throw noSession();
  const row = await sessionFileAt(db, agent, (path ?? ((id) => `${id}.jsonl`))(session));
  if (row?.owner !== caller.owner || row.deletedAt !== null || !(await mayRead(db, caller, row))) throw noSession();
  return { db, key: keyOf(deps), agent, row };
}

const chunksOf = (o: Opened, row: SessionFileRow = o.row): ChunkAt => async (from, to) =>
  (await readChunksUpTo(o.db, row.id, from, to)).map((chunk) => openChunk(o.key, o.agent, row.id, chunk.seq, chunk.body));

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

async function listSessions(deps: SessionPagesDeps, caller: Caller, rawAgent: string): Promise<Record<string, unknown>> {
  if (!caller.admin) throw adminsOnly();
  const db = deps.db();
  const agent = await ownAgent(db, caller, rawAgent);
  const rows = await listedSessions(db, caller.owner, agent);
  const key = rows.some((row) => row.title !== null) ? keyOf(deps) : null;
  const sessions = rows.map((row) => ({
    id: row.session,
    kind: row.kind,
    title: row.title === null || key === null ? 'Untitled session' : openTitle(key, agent, row.id, row.title),
    startedAt: iso(row.startedAt),
    lastAt: iso(row.lastAt ?? row.updatedAt),
    bytes: row.size,
    gitBranch: null,
    version: null,
  }));
  return { saving: true, sessions };
}

function beforeOf(raw: string | null): number {
  if (raw === null) return Number.MAX_SAFE_INTEGER;
  const at = Number(raw);
  if (!Number.isSafeInteger(at) || at < 0) throw new ApiError('before must be a byte offset', 400);
  return at;
}

async function transcript(deps: SessionPagesDeps, caller: Caller, [agent = '', session = '']: string[], query: URLSearchParams): Promise<Record<string, unknown>> {
  const o = await opened(deps, caller, agent, session);
  const slice = await transcriptBefore(chunksOf(o), o.row.size, beforeOf(query.get('before')));
  return { size: o.row.size, ...slice };
}

async function toolCall(deps: SessionPagesDeps, caller: Caller, [agent = '', session = '', toolUse = '']: string[]): Promise<Record<string, unknown>> {
  if (!TOOL_USE_RE.test(toolUse)) throw new ApiError('no such tool call', 404);
  const o = await opened(deps, caller, agent, session);
  const workers = await workersOf(o.db, o.row.id);
  const call = await toolCallIn([o.row, ...workers].map((row) => ({ chunkAt: chunksOf(o, row), size: row.size })), toolUse);
  if (call === null) throw new ApiError('no such tool call', 404);
  return { call };
}

const workerAnswer = async (o: Opened): Promise<Record<string, unknown>> => ({ parts: workerParts(await tailLines(chunksOf(o), o.row.size)) });

async function worker(deps: SessionPagesDeps, caller: Caller, [agent = '', session = '', id = '']: string[]): Promise<Record<string, unknown>> {
  if (!WORKER_ID_RE.test(id)) throw new ApiError('no such worker', 404);
  return workerAnswer(await opened(deps, caller, agent, session, (s) => `${s}/subagents/agent-${id}.jsonl`));
}

const noChatWorker = (): ApiError => new ApiError("Metro does not hold this worker's steps.", 404);

async function readableChat(db: Database, caller: Caller, raw: string): Promise<ChatRow> {
  const id = parseId(raw);
  const chat = id === null ? null : await chatOf(db, caller.owner, id);
  if (chat === null || !(await mayReadChat(db, caller, chat))) throw new ApiError('no such chat', 404);
  return chat;
}

async function chatWorker(deps: SessionPagesDeps, caller: Caller, [rawChat = '', id = '']: string[]): Promise<Record<string, unknown>> {
  if (!WORKER_ID_RE.test(id)) throw noChatWorker();
  const db = deps.db();
  const chat = await readableChat(db, caller, rawChat);
  const own = await chatWorkerSteps(db, keyOf(deps), chat, id);
  if (own !== null) return { parts: own };
  const session = await chatSessionOf(db, chat.id);
  const row = session === null ? null : await sessionFileAt(db, chat.agent, `${session}/subagents/agent-${id}.jsonl`);
  if (row?.owner !== caller.owner || row.deletedAt !== null || row.chat !== chat.id) throw noChatWorker();
  return workerAnswer({ db, key: keyOf(deps), agent: chat.agent, row });
}

async function remove(deps: SessionPagesDeps, caller: Caller, [agent = '', session = '']: string[]): Promise<Record<string, unknown>> {
  if (!caller.admin) throw new ApiError('Only an admin of the organization can delete a session.', 403);
  const o = await opened(deps, caller, agent, session);
  const files = await dropSession(o.db, o.agent, o.row.session, deps.now());
  log.info({ agent: o.agent, files }, 'sessions: a session was deleted');
  return { deleted: o.row.session };
}

async function streamRaw(req: IncomingMessage, res: ServerResponse, deps: SessionPagesDeps, caller: Caller, [agent = '', session = '']: string[]): Promise<void> {
  if (!caller.admin) throw adminsOnly();
  const o = await opened(deps, caller, agent, session);
  const count = chunkCount(o.row.size);
  if ((await storedChunks(o.db, o.row.id)).count !== count) throw new ApiError('This session is still being saved to Metro. Try again in a few minutes.', 409);
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...cors(req) });
  const read = chunksOf(o);
  for (let from = 0; from < count; from += RAW_BATCH) {
    for (const part of await read(from, Math.min(count, from + RAW_BATCH) - 1)) {
      if (!res.write(part)) await new Promise((resolve) => res.once('drain', resolve));
    }
  }
  res.end();
}

type Route = (deps: SessionPagesDeps, caller: Caller, params: string[], query: URLSearchParams) => Promise<Record<string, unknown>>;
type Stream = (req: IncomingMessage, res: ServerResponse, deps: SessionPagesDeps, caller: Caller, params: string[]) => Promise<void>;

type Entry = { path: RegExp; method: string } & ({ kind: 'json'; run: Route } | { kind: 'stream'; run: Stream });

const BASE = `^/api/agents/${ID}/sessions`;
const ROUTES: Entry[] = [
  { path: new RegExp(`${BASE}/?$`), method: 'GET', kind: 'json', run: (deps, caller, [agent = '']) => listSessions(deps, caller, agent) },
  { path: new RegExp(`${BASE}/${SESSION}/transcript$`), method: 'GET', kind: 'json', run: transcript },
  { path: new RegExp(`${BASE}/${SESSION}/tools/([^/]{1,128})$`), method: 'GET', kind: 'json', run: toolCall },
  { path: new RegExp(`${BASE}/${SESSION}/workers/([^/]{1,64})$`), method: 'GET', kind: 'json', run: worker },
  { path: new RegExp(`${BASE}/${SESSION}/raw$`), method: 'GET', kind: 'stream', run: streamRaw },
  { path: new RegExp(`${BASE}/${SESSION}$`), method: 'DELETE', kind: 'json', run: remove },
  { path: new RegExp(`^/api/chats/${ID}/workers/([^/]{1,64})$`), method: 'GET', kind: 'json', run: chatWorker },
];

export async function callerFrom(req: IncomingMessage, keys: KeySource): Promise<Caller> {
  const { session, owner } = await callerOf(req, keys);
  return { userId: session.userId, admin: session.role === 'admin', owner };
}

async function served(req: IncomingMessage, res: ServerResponse, deps: SessionPagesDeps, entry: Entry, path: string, search: string): Promise<void> {
  const caller = await callerFrom(req, deps.keys);
  const params = entry.path.exec(path)?.slice(1) ?? [];
  if (entry.kind === 'stream') await entry.run(req, res, deps, caller, params);
  else sendJson(req, res, 200, await entry.run(deps, caller, params, new URLSearchParams(search)));
}

export function handleSessionPagesRequest(req: IncomingMessage, res: ServerResponse, deps: SessionPagesDeps): boolean {
  const [path = '', search = ''] = (req.url ?? '').split('?');
  const matching = ROUTES.filter((route) => route.path.test(path));
  if (matching.length === 0) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  const entry = matching.find((route) => route.method === req.method);
  if (entry === undefined) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  served(req, res, deps, entry, path, search).catch((err: unknown) => {
    if (res.headersSent) res.destroy();
    else apiFailure(req, res, err, 'sessions');
  });
  return true;
}
