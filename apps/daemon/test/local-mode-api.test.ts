import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepEnv } from './env.ts';
import { auth, TEST_OWNER, type Who } from './identity-helper.ts';
import { serveApi, type Served } from './serve.ts';
import { handleModeRequest } from '@metro-labs/http/mode-api';
import { handleSessionApis, type SessionApis } from '../src/routes/session-apis.js';
import { setLocalOwner, ensureLocalAgent } from '../src/agents/file-admin.ts';
import { loadAgent } from '../src/agents/load.ts';
import { localSessionApis } from '../src/routes/local-mode.js';
import { agentIdForKey, setKeyMap } from '../src/agents/keys.js';

const OWNER = TEST_OWNER;
const restoreEnv = keepEnv('METRO_AGENTS_DIR', 'METRO_WEBHOOK_PORT');
let dir = '';
let server: Served;
let base = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-local-'));
  process.env.METRO_AGENTS_DIR = dir;
  process.env.METRO_WEBHOOK_PORT = '8420';
  setKeyMap([]);
  const apis: SessionApis = localSessionApis({
    restart: () => undefined,
    stop: () => undefined,
  });
  server = await serveApi((req, res) => (apis.mode !== undefined && handleModeRequest(req, res, apis.mode)) || handleSessionApis(req, res, apis));
  base = server.base;
});

afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
  restoreEnv();
});

const J = { 'content-type': 'application/json' };
const call = async (method: string, path: string, token?: Who, body?: unknown): Promise<Response> =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token === undefined ? {} : { authorization: await auth(token) }),
      ...(body === undefined ? {} : J),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const session: Who = OWNER;
let agentId = '';
let key = '';

describe('a local daemon, end to end over http', () => {
  test('it says it is local and unowned', async () => {
    expect(await (await call('GET', '/api/mode')).json()).toEqual({ mode: 'local', owner: null, version: expect.any(String) });
    expect((await call('OPTIONS', '/api/mode')).status).toBe(204);
    expect((await call('POST', '/api/mode')).status).toBe(405);
  });

  test('the operator sets the owner organization, and no session is still 401', async () => {
    setLocalOwner(OWNER, dir);
    expect(((await (await call('GET', '/api/mode')).json()) as { owner: string }).owner).toBe(OWNER);
    expect((await call('GET', '/api/agents')).status).toBe(401);
  });

  test('the daemon makes the agent itself; the list shows it, never its key', async () => {
    expect(ensureLocalAgent(dir)).toBe('created');
    expect(existsSync(join(dir, 'agent.json'))).toBe(true);
    expect((await call('POST', `/api/agents`, session, { name: 'suzy' })).status).toBe(405);
    const list = (await (await call('GET', `/api/agents`, session)).json()) as {
      agents: { id: string }[];
    };
    const made = list.agents[0];
    if (made === undefined) throw new Error('expected the agent');
    agentId = made.id;
    key = (JSON.parse(readFileSync(join(dir, 'agent.json'), 'utf8')) as { key: string }).key;
    loadAgent(dir);
    expect(agentIdForKey(key)).toBe(agentId);
    expect(list.agents).toEqual([{ id: agentId, name: null }]);
    expect(made).not.toHaveProperty('key');
    expect(made).not.toHaveProperty('endpoint');
  });

  test('what a local daemon refuses: channels, the key, delete, code, connector, local connector, connector sync and runtime routes are gone', async () => {
    for (const [method, path] of [
      ['GET', `/api/agents/${agentId}/accounts`],
      ['POST', `/api/agents/${agentId}/accounts/start`],
      ['GET', `/api/agents/${agentId}/bundle`],
      ['POST', '/api/agents/restore'],
      ['POST', `/api/agents/${agentId}/key`],
      ['DELETE', `/api/agents/${agentId}`],
      ['POST', `/api/agents/${agentId}/code`],
      ['POST', `/api/agents/${agentId}/connectors`],
      ['DELETE', `/api/agents/${agentId}/runtime`],
      ['GET', '/api/connectors'],
      ['POST', '/api/connectors'],
      ['GET', '/api/connectors/conn0000001/tools'],
      ['GET', '/api/connectors/migration-preview'],
      ['GET', '/api/connectors/migrations'],
      ['POST', '/api/connectors/transfer/prepare'],
      ['GET', '/api/connectors/sync'],
      ['PUT', '/api/connectors/sync'],
    ] as const)
      expect([path, (await call(method, path, session)).status]).toEqual([path, 404]);
    expect((await call('GET', '/api/connectors/callback?state=s&code=c')).status).toBe(404);
    expect(existsSync(join(dir, 'agent.json'))).toBe(true);
    expect(agentIdForKey(key)).toBe(agentId);
  });
});
