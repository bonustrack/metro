import type { IncomingMessage, ServerResponse } from 'node:http';
import { apiFailure, cors, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import type { Database } from '../db/client.js';
import { callerOf } from '../server-route.js';
import { watchApprovals } from './approvals.js';
import { LiveHub } from './hub.js';
import { chatReaders } from './readers.js';

const PATH = '/api/live';

export interface LiveApiDeps {
  keys: KeySource;
  hub: LiveHub;
}

export function handleLiveRequest(req: IncomingMessage, res: ServerResponse, deps: LiveApiDeps): boolean {
  if ((req.url ?? '').split('?')[0] !== PATH) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'GET') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  callerOf(req, deps.keys)
    .then(({ session, owner }) => {
      deps.hub.serve(req, res, session, owner);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'live');
    });
  return true;
}

export interface LiveService {
  hub: LiveHub;
  start: () => () => void;
}

export function liveService(db: () => Database, now: () => number): LiveService {
  const hub = new LiveHub({ readers: chatReaders(db), now });
  return { hub, start: () => watchApprovals({ db, hub, now }) };
}
