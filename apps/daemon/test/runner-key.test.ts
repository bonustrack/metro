import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureRunnerKey, readRunnerKey, RUNNER_KEY_FILE } from '../src/agents/runner-key.ts';
import { agentIdForKey, setKeyMap, setRunnerKey } from '../src/agents/keys.ts';
import { authenticate } from '../src/mcp/request-identity.ts';
import { boxGatewayHandler } from '../src/gateway/relay.ts';
import { viewFiles } from '../src/agent-user/view.ts';
import { localSessionApis } from '../src/routes/local-mode.ts';
import { handleSessionApis } from '../src/routes/session-apis.ts';
import { localCreateAgent, setLocalOwner } from '../src/agents/file-admin.ts';
import { auth } from './identity-helper.ts';
import { keepEnv } from './env.ts';
import { serve, serveApi, type Served } from './serve.ts';

const AGENT = 'agent000012';
const PROXIED = { 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'box.agents.metro.box' };
const dirs: string[] = [];
const fresh = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'metro-runner-key-'));
  dirs.push(dir);
  return dir;
};
const req = (url: string, headers: Record<string, string> = {}): IncomingMessage => ({ url, headers }) as unknown as IncomingMessage;

afterEach(() => {
  setKeyMap([]);
  setRunnerKey(null);
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('the runner key file', () => {
  test('is made once, 0600, and kept across boots', () => {
    const dir = fresh();
    const key = ensureRunnerKey(dir);
    expect(key).toMatch(/^mrk_[A-Za-z0-9_-]{43}$/);
    expect(statSync(join(dir, RUNNER_KEY_FILE)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, RUNNER_KEY_FILE), 'utf8')).toBe(`${key}\n`);
    expect(ensureRunnerKey(dir)).toBe(key);
    expect(readRunnerKey(dir)).toBe(key);
  });

  test('a file that holds no runner key is replaced by a new one', () => {
    const dir = fresh();
    writeFileSync(join(dir, RUNNER_KEY_FILE), 'not a key\n');
    expect(readRunnerKey(dir)).toBeNull();
    const key = ensureRunnerKey(dir);
    expect(key).toMatch(/^mrk_/);
    expect(readRunnerKey(dir)).toBe(key);
  });
});

describe('the runner key opens what the agent key opens', () => {
  const runner = `mrk_${'R'.repeat(43)}`;

  test('it is the same identity as the agent key, directly on the box', () => {
    setKeyMap([{ key: 'mk_agent', agentId: AGENT }]);
    setRunnerKey(runner);
    expect(agentIdForKey(runner)).toBe(AGENT);
    expect(authenticate(req('/mcp', { authorization: `Bearer ${runner}` }))).toEqual({ kind: 'agent', agentId: AGENT });
    expect(authenticate(req(`/mcp?token=${runner}`))).toEqual({ kind: 'agent', agentId: AGENT });
    expect(authenticate(req('/mcp/sessions/stage', { authorization: `Bearer ${runner}` }))).toEqual({ kind: 'agent', agentId: AGENT });
  });

  test('it is refused through the public address, exactly like the agent key', () => {
    setKeyMap([{ key: 'mk_agent', agentId: AGENT }]);
    setRunnerKey(runner);
    expect(authenticate(req('/mcp', { authorization: `Bearer ${runner}`, ...PROXIED }))).toBeNull();
    expect(authenticate(req('/mcp', { authorization: 'Bearer mk_agent', ...PROXIED }))).toBeNull();
  });

  test('it opens nothing before the agent exists, once cleared, or with another key', () => {
    setRunnerKey(runner);
    expect(agentIdForKey(runner)).toBeUndefined();
    setKeyMap([{ key: 'mk_agent', agentId: AGENT }]);
    expect(agentIdForKey(`mrk_${'X'.repeat(43)}`)).toBeUndefined();
    setRunnerKey(null);
    expect(agentIdForKey(runner)).toBeUndefined();
  });
});

describe('the gateway takes the runner key', () => {
  let upstream: Served;
  let box: Served;
  let restore: () => void;
  const runner = `mrk_${'G'.repeat(43)}`;
  const reached: string[] = [];

  beforeAll(async () => {
    restore = keepEnv('METRO_GATEWAY_URL', 'METRO_AGENTS_DIR');
    const dir = fresh();
    writeFileSync(join(dir, 'mcp-token'), `mcp_${'T'.repeat(43)}\n`);
    process.env.METRO_AGENTS_DIR = dir;
    upstream = await serve((request, res) => {
      reached.push(request.url ?? '');
      request.resume();
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
    process.env.METRO_GATEWAY_URL = upstream.base;
    box = await serveApi(boxGatewayHandler());
  });

  afterAll(async () => {
    await box.close();
    await upstream.close();
    restore();
  });

  const ask = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${box.base}/gateway/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"model":"m","messages":[]}' });

  test('directly on the box it goes up, and through the public address it is refused', async () => {
    setKeyMap([{ key: 'mk_agent', agentId: AGENT }]);
    setRunnerKey(runner);
    expect((await ask({ 'x-metro-key': runner })).status).toBe(200);
    expect(reached).toEqual(['/v1/messages']);
    expect((await ask({ 'x-metro-key': runner, ...PROXIED })).status).toBe(401);
    expect(reached).toHaveLength(1);
  });
});

describe('the runner key never leaves Metro', () => {
  test('the agent view removes it and no view file carries it', () => {
    const dir = fresh();
    const key = ensureRunnerKey(dir);
    writeFileSync(join(dir, 'agent.json'), `${JSON.stringify({ version: 1, id: AGENT, key: 'mk_agent', stations: [] })}\n`);
    const view = viewFiles(dir, () => null);
    expect(view.has(RUNNER_KEY_FILE)).toBe(true);
    expect(view.get(RUNNER_KEY_FILE)).toBeNull();
    expect([...view.values()].join('\n')).not.toContain(key);
  });

  test('the bundle of the agent does not carry it', async () => {
    const restore = keepEnv('METRO_AGENTS_DIR');
    const dir = fresh();
    process.env.METRO_AGENTS_DIR = dir;
    const owner = 'org_01TESTOWNER000000';
    setLocalOwner(owner, dir);
    const made = await localCreateAgent('Tony', dir);
    const key = ensureRunnerKey(dir);
    const apis = localSessionApis({
      syncStations: () => Promise.resolve(),
      restart: () => undefined,
      stop: () => undefined,
      gatherAccounts: () => Promise.resolve({ accounts: {}, unavailable: [] }),
      capabilities: () => ({}),
      prepareAccount: () => Promise.resolve({ config: {}, identity: {} }),
    });
    const server = await serveApi((request, res) => handleSessionApis(request, res, apis));
    try {
      const res = await fetch(`${server.base}/api/agents/${made.id}/bundle`, { headers: { authorization: await auth(owner) } });
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain(key);
    } finally {
      await server.close();
      restore();
    }
  });
});
