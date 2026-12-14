import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { apiFailure, apiSession, requireAdmin, cors, readJsonBody, sendJson, type ApiSession } from '@metro-labs/http/api-http';
import { ApiError } from '@metro-labs/http/api-error';
import { isRecord } from '@metro-labs/core/is-record';
import { listClaudeSettings, SETTINGS_MAX, writeClaudeSettings } from './settings.js';
import { setupAnswer, type SetupApiDeps } from './setup-api.js';
import {
  autostartEnabled,
  ensureSession,
  sessionSnapshot,
  sessionStatus,
  setAutostart,
  startSession,
  stopSession,
  type SessionDeps,
} from './session.js';
import { receiveSessionFile } from './session-files.js';
import { claudeDir, listClaudeProjects, memoryProject } from './files.js';

const PREFIX = '/api/claude';
const BODY_MAX = SETTINGS_MAX + 4096;
const WRITABLE = new Set(['GET', 'DELETE', 'PUT', 'POST']);

export interface ClaudeApiDeps extends SetupApiDeps {
  dir?: () => string;
}

const parts = (path: string): string[] => path.slice(PREFIX.length + 1).split('/').filter(Boolean);

const seenIn = (body: Record<string, unknown>): string | null | undefined =>
  'seenAt' in body ? (typeof body.seenAt === 'string' ? body.seenAt : null) : undefined;

async function writeAnswer(req: IncomingMessage, item: string, dir: string): Promise<unknown> {
  if (item === '') throw new ApiError('method not allowed', 405);
  const body = await readJsonBody(req, BODY_MAX);
  if (!isRecord(body) || typeof body.text !== 'string') throw new ApiError('text is required', 400);
  return writeClaudeSettings(item, body.text, seenIn(body), dir);
}

const ADMIN_ONLY = /^\/api\/claude\/(session|setup)(\/|$)/;
const SESSION = 'session';
const SETUP = 'setup';
const SETTINGS = 'settings';
const PROJECTS = 'projects';
const SESSIONS = 'sessions';

async function sessionCommand(body: Record<string, unknown>, session: SessionDeps): Promise<unknown> {
  if (body.action === 'start') {
    const status = await sessionStatus(session);
    if (!status.running && status.blocked !== null) throw new ApiError(`cannot start a Claude session: ${status.blocked}`, 409);
    const started = status.running ? status : await startSession(session);
    setAutostart(typeof body.autostart === 'boolean' ? body.autostart : true, session.agents);
    return { ...started, autostart: autostartEnabled(session.agents) };
  }
  if (body.action === 'stop') {
    setAutostart(false, session.agents);
    return stopSession(session, true);
  }
  if (body.action !== undefined) throw new ApiError('action must be start or stop', 400);
  if (typeof body.autostart === 'boolean') setAutostart(body.autostart, session.agents);
  if (body.autostart === true) await ensureSession(session);
  return sessionStatus(session);
}

async function sessionAnswer(req: IncomingMessage, deps: ClaudeApiDeps): Promise<unknown> {
  const session = deps.session ?? {};
  const method = req.method ?? 'GET';
  if (method === 'GET') return sessionStatus(session);
  if (method !== 'POST') throw new ApiError('method not allowed', 405);
  const body = await readJsonBody(req);
  if (!isRecord(body)) throw new ApiError('a body is required', 400);
  return sessionCommand(body, session);
}

const SINGLETONS: Record<string, (req: IncomingMessage, deps: ClaudeApiDeps) => Promise<unknown>> = {
  [SESSION]: sessionAnswer,
  [SETUP]: setupAnswer,
};

interface Asked {
  req: IncomingMessage;
  rest: string[];
  query: URLSearchParams;
  dir: string;
  session: ApiSession;
}

function settingsAnswer({ req, rest, dir }: Asked): unknown {
  const [, item = ''] = rest;
  if (req.method === 'PUT') return writeAnswer(req, item, dir);
  if (req.method !== 'GET') throw new ApiError('method not allowed', 405);
  if (item !== '') throw new ApiError('no such route', 404);
  return { files: listClaudeSettings(dir) };
}

function projectsAnswer({ req, rest, dir }: Asked): unknown {
  if (rest.length !== 1) throw new ApiError('no such route', 404);
  if (req.method !== 'GET') throw new ApiError('method not allowed', 405);
  return { projects: listClaudeProjects(dir), memoryProject: memoryProject() };
}

function sessionFileAnswer({ req, rest, query, dir, session }: Asked): Promise<unknown> {
  const [, item = ''] = rest;
  if (req.method !== 'PUT' || rest.length !== 2) throw new ApiError('no such route', 404);
  requireAdmin(session);
  if ((req.headers['content-type'] ?? '').includes('json')) throw new ApiError('send the session file as text/plain', 415);
  const project = query.get('project');
  if (project === null || project === '') throw new ApiError('project is required', 400);
  return receiveSessionFile(project, item, req, dir);
}

const FILES: Record<string, (asked: Asked) => unknown> = {
  [SETTINGS]: settingsAnswer,
  [PROJECTS]: projectsAnswer,
  [SESSIONS]: sessionFileAnswer,
};

function routed(req: IncomingMessage, url: { path: string; search: string }, deps: ClaudeApiDeps, session: ApiSession): unknown {
  const rest = parts(url.path);
  const [head = '', item = ''] = rest;
  const single = SINGLETONS[head];
  const files = FILES[head];
  if (files !== undefined) return files({ req, rest, query: new URLSearchParams(url.search), dir: (deps.dir ?? claudeDir)(), session });
  if (single === undefined) throw new ApiError('no such route', 404);
  if (item === '') return single(req, deps);
  if (req.method !== 'GET') throw new ApiError('method not allowed', 405);
  throw new ApiError('no such route', 404);
}

export function handleClaudeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ClaudeApiDeps,
): boolean {
  const [path = '', search = ''] = (req.url ?? '').split('?');
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (!WRITABLE.has(req.method ?? '')) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  apiSession(req)
    .then(async (session) => {
      if (!session) throw new ApiError('unauthorized', 401);
      if (path === `${PREFIX}/session/snapshot`) {
        if (req.method !== 'GET') throw new ApiError('method not allowed', 405);
        sendJson(req, res, 200, await sessionSnapshot(deps.session));
        return;
      }
      if (req.method !== 'GET' && ADMIN_ONLY.test(path.replace(/\/{2,}/g, '/'))) requireAdmin(session);
      sendJson(req, res, 200, await routed(req, { path, search }, deps, session));
    })
    .catch((err: unknown) => {
      if (err instanceof ApiError) apiFailure(req, res, err, 'claude-api');
      else {
        log.warn({ err: errMsg(err) }, 'claude-api: request failed');
        if (!res.headersSent) sendJson(req, res, 500, { error: 'claude-api failed' });
      }
    });
  return true;
}
