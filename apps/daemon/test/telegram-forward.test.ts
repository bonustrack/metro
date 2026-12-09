import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATIONS } from '@metro-labs/core/station-names';
import { auth, TEST_OWNER } from './identity-helper.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import type { AgentApiDeps } from '../src/agents/api.ts';
import { localSetForward } from '../src/agents/file-admin.ts';
import { fileSource } from '../src/agents/files.ts';
import { setAgentMap, setAllowlistMap, setDisabledAccounts, setForwardHosts } from '../src/agents/map.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { gatherAccounts, gatherAccountsForAgents } from '../src/mcp/accounts.ts';
import { reloadFrom } from '../src/stations/materialize.ts';
import { setTrainCallBackend } from '../src/stations/train-call.ts';

const AGENT = 'agentPat001';
const BOT = 'tgPat000001';
const THREEMA = 'thPat000001';
const URL_PATH = 'webhook/pat-archive-7f3c';
const TARGET = `https://n8n.anderra.ch/${URL_PATH}`;
const envName = (station: string): string => `${station.toUpperCase().replace(/-/g, '_')}_ACCOUNTS_FILE`;
const ENV = ['METRO_AGENTS_DIR', 'METRO_TRAINS_DIR', ...STATIONS.map(envName)];

const agentFile = {
  version: 1,
  id: AGENT,
  key: `mk_${'p'.repeat(43)}`,
  stations: [
    { station: 'telegram-bot', id: BOT, allowlist: ['42'], enabled: false, config: { token: '123:pat' } },
    { station: 'threema', id: THREEMA, allowlist: ['*'], enabled: true, config: { gatewayId: '*PATBOT1', secret: 's', privateKey: 'k' } },
  ],
};

let dir = '';
let synced: string[] = [];
let daemon: Daemon;
let saved: [string, string | undefined][] = [];

const deps = {
  listAgents: () => Promise.resolve([{ id: AGENT, name: 'pat' }]),
  gatherAccounts: gatherAccountsForAgents,
  capabilities: () => ({}),
  setForward: (agentId, station, accountId, forward) => localSetForward(agentId, station, accountId, forward, dir),
  syncStations: async (station) => {
    synced.push(station);
    await reloadFrom(fileSource);
  },
} as Partial<AgentApiDeps> as AgentApiDeps;

interface ForwardBody {
  forward?: { host: string } | null;
  secret?: { label: string; value: string; note: string };
  activated?: boolean;
  error?: string;
}

const stored = (): typeof agentFile => JSON.parse(readFileSync(join(dir, 'agent.json'), 'utf8')) as typeof agentFile;
const botConfig = (): Record<string, unknown> => stored().stations.find((s) => s.id === BOT)?.config ?? {};
const trainFile = (): Record<string, unknown>[] => JSON.parse(readFileSync(join(dir, 'telegram-bot-accounts.json'), 'utf8')) as Record<string, unknown>[];

async function call(method: string, path: string, body?: unknown, role: 'admin' | 'member' = 'admin'): Promise<{ status: number; body: ForwardBody }> {
  const res = await fetch(`${daemon.base}/api/agents/${AGENT}/accounts/${path}`, {
    method,
    headers: { authorization: await auth(TEST_OWNER, role), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as ForwardBody };
}

const setForward = (url: unknown): Promise<{ status: number; body: ForwardBody }> => call('PUT', `telegram-bot/${BOT}/forward`, { url });

async function pageList(): Promise<{ text: string; row: Record<string, unknown> | undefined; forwardsUpdates: unknown }> {
  const res = await fetch(`${daemon.base}/api/agents?accounts=1`, { headers: { authorization: await auth(TEST_OWNER, 'member') } });
  const text = await res.text();
  const body = JSON.parse(text) as { accounts: Record<string, Record<string, unknown>[]>; forwardsUpdates: unknown };
  return { text, row: body.accounts['telegram-bot']?.find((r) => r.id === BOT), forwardsUpdates: body.forwardsUpdates };
}

beforeAll(async () => {
  daemon = await bootDaemon({ agentApi: deps });
});

afterAll(async () => {
  await daemon.close();
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-tg-forward-'));
  saved = ENV.map((key) => [key, process.env[key]]);
  process.env.METRO_AGENTS_DIR = dir;
  process.env.METRO_TRAINS_DIR = join(dir, 'trains');
  for (const station of STATIONS) process.env[envName(station)] = join(dir, `${station}-accounts.json`);
  writeFileSync(join(dir, 'agent.json'), JSON.stringify(agentFile));
  await reloadFrom(fileSource);
  synced = [];
  setTrainCallBackend((train) => Promise.resolve({ result: { accounts: train === 'telegram-bot' ? [{ id: BOT, handle: '@pat_bot', username: 'pat_bot' }] : [] } }));
});

afterEach(() => {
  for (const [key, value] of saved)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  setAgentMap({}, {});
  setAllowlistMap({});
  setDisabledAccounts(new Set());
  setForwardHosts({});
  setKeyMap([]);
  rmSync(dir, { recursive: true, force: true });
});

describe('forwarding a Telegram bot updates to the owner webhook', () => {
  test('an admin sets it: the secret comes back once in Telegram charset, the train gets url and secret, and the station reloads', async () => {
    const { status, body } = await setForward(`  ${TARGET}  `);
    expect(status).toBe(200);
    expect(body.forward).toEqual({ host: 'n8n.anderra.ch' });
    expect(body.activated).toBe(true);
    expect(body.secret?.label).toBe('Secret token');
    expect(body.secret?.note).toContain('X-Telegram-Bot-Api-Secret-Token');
    const secret = body.secret?.value ?? '';
    expect(secret).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(synced).toEqual(['telegram-bot']);
    expect(botConfig()).toEqual({ token: '123:pat', forward: { url: TARGET, secret } });
    const kept = stored().stations.find((s) => s.id === BOT);
    expect([kept?.allowlist, kept?.enabled]).toEqual([['42'], false]);
    expect(trainFile()).toEqual([{ id: BOT, token: '123:pat', forward: { url: TARGET, secret } }]);
  });

  test('the secret and the url path are never listed again: the page sees only the host, the agent sees nothing', async () => {
    const secret = (await setForward(TARGET)).body.secret?.value ?? 'missing';
    const page = await pageList();
    expect(page.forwardsUpdates).toEqual(['telegram-bot']);
    expect(page.row?.forward).toEqual({ host: 'n8n.anderra.ch' });
    expect(page.text).not.toContain(secret);
    expect(page.text).not.toContain(URL_PATH);
    const agent = JSON.stringify(await gatherAccounts(new Set([AGENT])));
    expect(agent).toContain(BOT);
    expect(agent).not.toContain(secret);
    expect(agent).not.toContain('n8n.anderra.ch');
    expect(agent).not.toContain('forward');
  });

  test('setting it again rotates the secret, and removing it takes url and secret away and reloads', async () => {
    const first = (await setForward(TARGET)).body.secret?.value;
    const second = (await setForward('https://crm.anderra.ch/telegram')).body.secret?.value;
    expect(second).not.toBe(first);
    expect(botConfig()).toEqual({ token: '123:pat', forward: { url: 'https://crm.anderra.ch/telegram', secret: second } });
    expect((await pageList()).row?.forward).toEqual({ host: 'crm.anderra.ch' });

    const removed = await call('DELETE', `telegram-bot/${BOT}/forward`);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ agentId: AGENT, station: 'telegram-bot', accountId: BOT, forward: null, activated: true } as ForwardBody);
    expect(botConfig()).toEqual({ token: '123:pat' });
    expect(trainFile()).toEqual([{ id: BOT, token: '123:pat' }]);
    expect((await pageList()).row).not.toHaveProperty('forward');
    expect(synced).toEqual(['telegram-bot', 'telegram-bot', 'telegram-bot']);
  });

  test('a bad or private url, a member, a station that cannot forward and an unknown channel are refused, and nothing is written or reloaded', async () => {
    const before = readFileSync(join(dir, 'agent.json'), 'utf8');
    const why = 'the url must be a public https address, with no user name, password or fragment';
    for (const url of [
      undefined,
      '   ',
      42,
      'n8n.anderra.ch/webhook',
      'http://n8n.anderra.ch/webhook',
      'ftp://n8n.anderra.ch/webhook',
      'https://pat:hunter2@n8n.anderra.ch/webhook',
      'https://n8n.anderra.ch/webhook#part',
      'https://n8n.anderra.ch/web hook',
      'https://n8n.anderra.ch/web\u2028hook',
      `https://n8n.anderra.ch/${'a'.repeat(2048)}`,
      'https://localhost/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://169.254.169.254/latest',
      'https://172.31.25.236/hook',
      'https://[::1]/hook',
      'https://metro.internal/hook',
      'https://nodots/hook',
    ]) {
      const { status, body } = await setForward(url);
      expect([url, status, body.error]).toEqual([url, 400, why]);
    }
    for (const method of ['PUT', 'DELETE']) {
      const member = await call(method, `telegram-bot/${BOT}/forward`, { url: TARGET }, 'member');
      expect([method, member.status, member.body.error]).toEqual([method, 403, 'this needs the admin role in your organization']);
    }
    const threema = await call('PUT', `threema/${THREEMA}/forward`, { url: TARGET });
    expect([threema.status, threema.body.error]).toEqual([400, 'threema cannot forward updates']);
    expect((await call('DELETE', `threema/${THREEMA}/forward`)).status).toBe(400);
    expect((await call('PUT', 'telegram-bot/tgGone00001/forward', { url: TARGET })).status).toBe(404);
    expect((await call('GET', `telegram-bot/${BOT}/forward`)).status).toBe(405);
    const anonymous = await fetch(`${daemon.base}/api/agents/${AGENT}/accounts/telegram-bot/${BOT}/forward`, { method: 'DELETE' });
    expect(anonymous.status).toBe(401);
    expect(readFileSync(join(dir, 'agent.json'), 'utf8')).toBe(before);
    expect(synced).toEqual([]);
  });
});
