import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { handleTable, ID, type TableRoute } from '../server-route.js';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentPlace, storePlace } from './model.js';
import { listMemory, listStoreNotes, readNote, readVersion } from './read.js';
import { orgMemoryUsage } from './org-usage.js';
import { createStore, deleteStore, giveStore, listStores, takeStore, updateStore } from './stores.js';
import { memoryUsage } from './usage.js';
import { createNote, editNote, relocateNote, removeNote, restoreVersion } from './write.js';

const BODY_MAX = 8 * 1024 * 1024;

export interface MemoryApiDeps extends MemoryDeps {
  keys: KeySource;
}

const body = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, BODY_MAX);
const query = (req: IncomingMessage, name: string): string | null => new URL(req.url ?? '/', 'http://localhost').searchParams.get(name);

const NOTE = `/memory/${ID}`;
const STORE = `/api/memory/stores/${ID}`;
const STORE_NOTE = `${STORE}/notes/${ID}`;

const ROUTES: TableRoute<MemoryApiDeps>[] = [
  {
    path: new RegExp(`^/api/agents/${ID}/memory/?$`),
    methods: {
      GET: (deps, caller, [agent = '']) => listMemory(deps, caller, agent),
      POST: async (deps, caller, [agent = ''], req) => createNote(deps, caller, agentPlace(caller, agent), await body(req)),
    },
  },
  {
    path: /^\/api\/memory\/usage$/,
    methods: { GET: (deps, caller, _params, req) => orgMemoryUsage(deps, caller, query(req, 'days')) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}/memory/usage$`),
    methods: { GET: (deps, caller, [agent = ''], req) => memoryUsage(deps, caller, agent, query(req, 'days')) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}$`),
    methods: {
      GET: (deps, caller, [agent = '', note = '']) => readNote(deps, caller, agentPlace(caller, agent), note),
      PUT: async (deps, caller, [agent = '', note = ''], req) => editNote(deps, caller, agentPlace(caller, agent), note, await body(req)),
      DELETE: async (deps, caller, [agent = '', note = ''], req) => removeNote(deps, caller, agentPlace(caller, agent), note, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/versions/([0-9]{1,9})$`),
    methods: { GET: (deps, caller, [agent = '', note = '', revision = '']) => readVersion(deps, caller, agentPlace(caller, agent), note, revision) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/restore$`),
    methods: { POST: async (deps, caller, [agent = '', note = ''], req) => restoreVersion(deps, caller, agentPlace(caller, agent), note, await body(req)) },
  },
  {
    path: new RegExp(`^/api/agents/${ID}${NOTE}/move$`),
    methods: { POST: async (deps, caller, [agent = '', note = ''], req) => relocateNote(deps, caller, agentPlace(caller, agent), note, await body(req)) },
  },
  {
    path: /^\/api\/memory\/stores\/?$/,
    methods: {
      GET: (deps, caller) => listStores(deps, caller),
      POST: async (deps, caller, _params, req) => createStore(deps, caller, await body(req)),
    },
  },
  {
    path: new RegExp(`^${STORE}$`),
    methods: {
      PATCH: async (deps, caller, [store = ''], req) => updateStore(deps, caller, store, await body(req)),
      DELETE: (deps, caller, [store = '']) => deleteStore(deps, caller, store),
    },
  },
  {
    path: new RegExp(`^${STORE}/agents/${ID}$`),
    methods: {
      PUT: async (deps, caller, [store = '', agent = ''], req) => giveStore(deps, caller, store, agent, await body(req)),
      DELETE: (deps, caller, [store = '', agent = '']) => takeStore(deps, caller, store, agent),
    },
  },
  {
    path: new RegExp(`^${STORE}/notes/?$`),
    methods: {
      GET: (deps, caller, [store = '']) => listStoreNotes(deps, caller, storePlace(caller, store)),
      POST: async (deps, caller, [store = ''], req) => createNote(deps, caller, storePlace(caller, store), await body(req)),
    },
  },
  {
    path: new RegExp(`^${STORE_NOTE}$`),
    methods: {
      GET: (deps, caller, [store = '', note = '']) => readNote(deps, caller, storePlace(caller, store), note),
      PUT: async (deps, caller, [store = '', note = ''], req) => editNote(deps, caller, storePlace(caller, store), note, await body(req)),
      DELETE: async (deps, caller, [store = '', note = ''], req) => removeNote(deps, caller, storePlace(caller, store), note, await body(req)),
    },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/versions/([0-9]{1,9})$`),
    methods: { GET: (deps, caller, [store = '', note = '', revision = '']) => readVersion(deps, caller, storePlace(caller, store), note, revision) },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/restore$`),
    methods: { POST: async (deps, caller, [store = '', note = ''], req) => restoreVersion(deps, caller, storePlace(caller, store), note, await body(req)) },
  },
  {
    path: new RegExp(`^${STORE_NOTE}/move$`),
    methods: { POST: async (deps, caller, [store = '', note = ''], req) => relocateNote(deps, caller, storePlace(caller, store), note, await body(req)) },
  },
];

export function handleMemoryApiRequest(req: IncomingMessage, res: ServerResponse, deps: MemoryApiDeps): boolean {
  return handleTable(req, res, deps, ROUTES, { label: 'memory' });
}
