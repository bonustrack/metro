import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { failureText } from '@metro-labs/connectors/db/errors';
import { callerOf } from '../server-route.js';
import { copySkills, type SkillsCopyDeps } from './copy.js';
import type { Caller } from './model.js';
import { agentSkills, downloadFile, listSkills, RawFile, readRevision, readSkill } from './read.js';
import { addSource, listSources, removeSource, syncSourceNow, updateSource } from './sources.js';
import { skillUsage, usageOverview } from './usage.js';
import { createSkill, deleteSkill, restoreSkill, reviseSkill, setSkillAgents, uploadFile } from './write.js';

const ID = '([A-Za-z0-9_-]{11})';
const FILES_BODY_MAX = 16 * 1024 * 1024;
const SMALL_BODY_MAX = 64 * 1024;

export interface SkillsApiDeps extends SkillsCopyDeps {
  keys: KeySource;
}

type Handler = (deps: SkillsApiDeps, caller: Caller, params: string[], req: IncomingMessage) => Promise<unknown>;

interface Route {
  path: RegExp;
  methods: Partial<Record<string, Handler>>;
}

const files = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, FILES_BODY_MAX);
const small = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, SMALL_BODY_MAX);
const query = (req: IncomingMessage, name: string): string | null => new URL(req.url ?? '/', 'http://api.invalid').searchParams.get(name);

function filePath(raw: string): string {
  try {
    return raw.split('/').map((part) => decodeURIComponent(part)).join('/');
  } catch {
    throw new ApiError('no such file', 404);
  }
}

const ROUTES: Route[] = [
  {
    path: /^\/api\/skills\/?$/,
    methods: {
      GET: (deps, caller) => listSkills(deps, caller),
      POST: async (deps, caller, _p, req) => createSkill(deps, caller, await files(req)),
    },
  },
  {
    path: /^\/api\/skills\/copy$/,
    methods: { POST: async (deps, caller, _p, req) => copySkills(deps, caller, await small(req)) },
  },
  {
    path: /^\/api\/skills\/usage$/,
    methods: { GET: (deps, caller, _p, req) => usageOverview(deps, caller, query(req, 'days')) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/usage$`),
    methods: { GET: (deps, caller, [id = ''], req) => skillUsage(deps, caller, id, query(req, 'days')) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}$`),
    methods: {
      GET: (deps, caller, [id = '']) => readSkill(deps, caller, id),
      PUT: async (deps, caller, [id = ''], req) => reviseSkill(deps, caller, id, await files(req)),
      DELETE: (deps, caller, [id = '']) => deleteSkill(deps, caller, id),
    },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/revisions/([0-9]{1,9})$`),
    methods: { GET: (deps, caller, [id = '', revision = '']) => readRevision(deps, caller, id, revision) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/files/(.+)$`),
    methods: { GET: (deps, caller, [id = '', path = ''], req) => downloadFile(deps, caller, id, filePath(path), query(req, 'revision')) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/uploads$`),
    methods: { PUT: (deps, caller, [id = ''], req) => uploadFile(deps, caller, id, req) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/restore$`),
    methods: { POST: async (deps, caller, [id = ''], req) => restoreSkill(deps, caller, id, await small(req)) },
  },
  {
    path: new RegExp(`^/api/skills/${ID}/agents$`),
    methods: { PUT: async (deps, caller, [id = ''], req) => setSkillAgents(deps, caller, id, await small(req)) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}/skills$`),
    methods: { GET: (deps, caller, [id = '']) => agentSkills(deps, caller, id) },
  },
  {
    path: /^\/api\/skill-sources\/?$/,
    methods: {
      GET: (deps, caller) => listSources(deps, caller),
      POST: async (deps, caller, _p, req) => addSource(deps, caller, await small(req)),
    },
  },
  {
    path: new RegExp(`^/api/skill-sources/${ID}$`),
    methods: {
      PUT: async (deps, caller, [id = ''], req) => updateSource(deps, caller, id, await small(req)),
      DELETE: (deps, caller, [id = '']) => removeSource(deps, caller, id),
    },
  },
  {
    path: new RegExp(`^/api/skill-sources/${ID}/sync$`),
    methods: { POST: (deps, caller, [id = '']) => syncSourceNow(deps, caller, id) },
  },
];

function sendFile(req: IncomingMessage, res: ServerResponse, file: RawFile): void {
  res.writeHead(200, {
    ...cors(req),
    'content-type': file.type.startsWith('text/') ? `${file.type}; charset=utf-8` : file.type,
    'content-length': String(file.bytes.byteLength),
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  });
  res.end(file.bytes);
}

async function answer(req: IncomingMessage, deps: SkillsApiDeps, handler: Handler, params: string[]): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  return handler(deps, caller, params, req);
}

export function handleSkillsApiRequest(req: IncomingMessage, res: ServerResponse, deps: SkillsApiDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const route = ROUTES.find((r) => r.path.test(path));
  if (route === undefined) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  const handler = route.methods[req.method ?? ''];
  if (handler === undefined) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  const params = route.path.exec(path)?.slice(1) ?? [];
  answer(req, deps, handler, params)
    .then((result) => {
      if (result instanceof RawFile) sendFile(req, res, result);
      else sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'skills');
    });
  return true;
}
