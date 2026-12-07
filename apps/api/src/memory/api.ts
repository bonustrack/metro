import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { failureText } from '@metro-labs/connectors/db/errors';
import { callerOf } from '../server-route.js';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentPlace, storePlace, type Caller } from './model.js';
import { listMemory, listStoreNotes, readNote, readVersion } from './read.js';
import { orgMemoryUsage } from './org-usage.js';
import { createStore, deleteStore, giveStore, listStores, takeStore, updateStore } from './stores.js';
import { memoryUsage } from './usage.js';
import { createNote, editNote, relocateNote, removeNote, restoreVersion } from './write.js';

const ID = '([A-Za-z0-9_-]{11})';
const BODY_MAX = 8 * 1024 * 1024;

export interface MemoryApiDeps extends MemoryDeps {
  keys: KeySource;
}

type Handler = (deps: MemoryApiDeps, caller: Caller, params: string[], body: () => Promise<unknown>, query: URLSearchParams) => Promise<unknown>;

interface Route {
  path: RegExp;
  methods: Partial<Record<string, Handler>>;
}

const NOTE = `/memory/${ID}`;
const STORE = `/api/memory/stores/${ID}`;
const STORE_NOTE = `${STORE}/notes/${ID}`;

const ROUTES: Route[] = [
  {
    path: new RegExp(`^/api/agents/${ID}/memory/?$`),
    methods: {
      GET: (deps, caller, [agent = '']) => listMemory(deps, caller, agent),
      POST: async (deps, caller, [agent = ''], body) => createNote(deps, caller, agentPlace(caller, agent), await body()),
    },
  },
  {
    path: /^\/api\/memory\/usage$/,
    methods: { GET: (deps, caller, _params, _body, query) => orgMemoryUsage(deps, caller, query.get('days')) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}/memory/usage$`),
    methods: { GET: (deps, caller, [agent = ''], _body, query) => memoryUsage(deps, caller, agent, query.get('days')) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}$`),
    methods: {
      GET: (deps, caller, [agent = '', note = '']) => readNote(deps, caller, agentPlace(caller, agent), note),
      PUT: async (deps, caller, [agent = '', note = ''], body) => editNote(deps, caller, agentPlace(caller, agent), note, await body()),
      DELETE: async (deps, caller, [agent = '', note = ''], body) => removeNote(deps, caller, agentPlace(caller, agent), note, await body()),
    },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/versions/([0-9]{1,9})$`),
    methods: { GET: (deps, caller, [agent = '', note = '', revision = '']) => readVersion(deps, caller, agentPlace(caller, agent), note, revision) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/restore$`),
    methods: { POST: async (deps, caller, [agent = '', note = ''], body) => restoreVersion(deps, caller, agentPlace(caller, agent), note, await body()) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/move$`),
    methods: { POST: async (deps, caller, [agent = '', note = ''], body) => relocateNote(deps, caller, agentPlace(caller, agent), note, await body()) },
  },
  {
    path: /^\/api\/memory\/stores\/?$/,
    methods: {
      GET: (deps, caller) => listStores(deps, caller),
      POST: async (deps, caller, _params, body) => createStore(deps, caller, await body()),
    },
  },
  {
    path: new RegExp(`^${STORE}$`),
    methods: {
      PATCH: async (deps, caller, [store = ''], body) => updateStore(deps, caller, store, await body()),
      DELETE: (deps, caller, [store = '']) => deleteStore(deps, caller, store),
    },
  },
  {
    path: new RegExp(`^${STORE}/agents/${ID}$`),
    methods: {
      PUT: async (deps, caller, [store = '', agent = ''], body) => giveStore(deps, caller, store, agent, await body()),
      DELETE: (deps, caller, [store = '', agent = '']) => takeStore(deps, caller, store, agent),
    },
  },
  {
    path: new RegExp(`^${STORE}/notes/?$`),
    methods: {
      GET: (deps, caller, [store = '']) => listStoreNotes(deps, caller, storePlace(caller, store)),
      POST: async (deps, caller, [store = ''], body) => createNote(deps, caller, storePlace(caller, store), await body()),
    },
  },
  {
    path: new RegExp(`^${STORE_NOTE}$`),
    methods: {
      GET: (deps, caller, [store = '', note = '']) => readNote(deps, caller, storePlace(caller, store), note),
      PUT: async (deps, caller, [store = '', note = ''], body) => editNote(deps, caller, storePlace(caller, store), note, await body()),
      DELETE: async (deps, caller, [store = '', note = ''], body) => removeNote(deps, caller, storePlace(caller, store), note, await body()),
    },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/versions/([0-9]{1,9})$`),
    methods: { GET: (deps, caller, [store = '', note = '', revision = '']) => readVersion(deps, caller, storePlace(caller, store), note, revision) },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/restore$`),
    methods: { POST: async (deps, caller, [store = '', note = ''], body) => restoreVersion(deps, caller, storePlace(caller, store), note, await body()) },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/move$`),
    methods: { POST: async (deps, caller, [store = '', note = ''], body) => relocateNote(deps, caller, storePlace(caller, store), note, await body()) },
  },
];

async function answer(req: IncomingMessage, deps: MemoryApiDeps, handler: Handler, params: string[]): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  return handler(deps, caller, params, () => readJsonBody(req, BODY_MAX), new URL(req.url ?? '/', 'http://localhost').searchParams);
}

export function handleMemoryApiRequest(req: IncomingMessage, res: ServerResponse, deps: MemoryApiDeps): boolean {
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
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'memory');
    });
  return true;
}
