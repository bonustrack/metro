/**
 * A box runs one agent, so the daemon holds one MCP session at a time. These
 * pin what that single slot still has to do, over real HTTP against the real
 * `createMetroMcp`: the runner initializing again supersedes, an unknown id is
 * adopted, a message sent while the agent was away is replayed, a line whose
 * account maps to no agent is never delivered, and another client on the box
 * (a worker's script) gets a tools-only side session that never takes the
 * agent's stream.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { createMetroMcp } from '../src/mcp/index.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { setAgentMap } from '../src/agents/map.ts';
import { publishEvent } from '@metro-labs/core/events';
import { initSession, mcpHeaders, msgOn as msg, openGet, RUNNER } from './mcp-probe.ts';
import { serve, type Served } from './serve.ts';
import { settle, waitFor } from './wait.ts';

const TOKEN = 'mk_one_tony';
const ACCOUNT = 'a1-onetony';
const STRAY_ACCOUNT = 'a9-unmapped';
const LINE = `metro://whatsapp/${ACCOUNT}/111@lid`;
const STRAY_LINE = `metro://whatsapp/${STRAY_ACCOUNT}/222@lid`;

let server: Served | undefined;
let base = '';
let switchModel: (model: string | null) => boolean = () => false;

const url = (): string => `${base}/mcp?token=${TOKEN}`;

beforeAll(async () => {
  setKeyMap([{ key: TOKEN, agentId: 'agent000001' }]);
  setAgentMap({ [`whatsapp/${ACCOUNT}`]: 'agent000001' }, { ['agent000001']: 'Tony' });
  const handler = await createMetroMcp();
  handler.startInbound();
  switchModel = handler.switchModel;
  server = await serve((req, res) => {
    void handler.httpHandler(req, res);
  });
  base = server.base;
});

afterAll(async () => {
  setKeyMap([]);
  setAgentMap({}, {});
  await server?.close();
});

const toolsList = (sessionId?: string): Promise<Response> =>
  fetch(url(), { method: 'POST', headers: mcpHeaders(sessionId), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });

describe('one session per box', () => {
  test('a second initialize supersedes the first and ends its stream', async () => {
    const first = await initSession(url(), RUNNER);
    const old = await openGet(url(), first);
    await settle(150);
    const second = await initSession(url(), RUNNER);
    expect(second).not.toBe(first);
    await waitFor(() => old.ended());
    expect(old.ended()).toBe(true);

    const fresh = await openGet(url(), second);
    await settle(150);
    const text = `after-reinit-${randomUUID()}`;
    publishEvent(msg(LINE, text));
    await waitFor(() => fresh.raw().includes(text));
    expect(fresh.raw()).toContain(text);
    await old.stop();
    await fresh.stop();
  }, 30000);

  test('an unknown session id is adopted, not refused', async () => {
    const stale = randomUUID();
    const res = await toolsList(stale);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('mcp-session-id')).toBe(stale);
    expect(body).toContain('"tools"');
  }, 30000);

  test('a line whose account maps to no agent is never delivered', async () => {
    const sessionId = await initSession(url(), RUNNER);
    const stream = await openGet(url(), sessionId);
    await settle(150);
    const stray = `stray-${randomUUID()}`;
    const mine = `mine-${randomUUID()}`;
    publishEvent(msg(STRAY_LINE, stray));
    publishEvent(msg(LINE, mine));
    await waitFor(() => stream.raw().includes(mine));
    const body = stream.raw();
    await stream.stop();
    expect(body).toContain(mine);
    expect(body).not.toContain(stray);
    expect(body).not.toContain(STRAY_ACCOUNT);
  }, 30000);

  test('a gap message arrives after reconnecting a dropped stream', async () => {
    const sessionId = await initSession(url(), RUNNER);
    const first = await openGet(url(), sessionId);
    await settle(150);
    await first.stop();
    await settle(150);

    const gap = `gap-${randomUUID()}`;
    publishEvent(msg(LINE, gap));
    await settle(150);

    const second = await openGet(url(), sessionId);
    await waitFor(() => second.raw().includes(gap));
    const body = second.raw();
    await second.stop();
    expect(body).toContain(gap);
  }, 30000);

  test('a gap message survives a full re-initialize', async () => {
    const firstSession = await initSession(url(), RUNNER);
    const first = await openGet(url(), firstSession);
    await settle(150);
    await first.stop();
    await settle(150);

    const gap = `gap-across-init-${randomUUID()}`;
    publishEvent(msg(LINE, gap));
    await settle(150);

    const secondSession = await initSession(url(), RUNNER);
    const second = await openGet(url(), secondSession);
    await waitFor(() => second.raw().includes(gap));
    const body = second.raw();
    await second.stop();
    expect(body).toContain(gap);
  }, 30000);

  test('another client on the box gets a side session and the agent keeps its stream', async () => {
    const agent = await initSession(url(), RUNNER);
    const stream = await openGet(url(), agent);
    await settle(150);
    const script = await initSession(url());
    expect(script).not.toBe(agent);
    const listed = await toolsList(script);
    expect(listed.status).toBe(200);
    expect(await listed.text()).toContain('"tools"');
    await settle(150);
    expect(stream.ended()).toBe(false);
    const text = `while-a-script-runs-${randomUUID()}`;
    publishEvent(msg(LINE, text));
    await waitFor(() => stream.raw().includes(text));
    expect(stream.raw()).toContain(text);
    await stream.stop();
  }, 30000);

  test('a side session cannot open a channel stream', async () => {
    const agent = await initSession(url(), RUNNER);
    const stream = await openGet(url(), agent);
    await settle(150);
    const script = await initSession(url());
    const sideStream = await openGet(url(), script);
    expect(sideStream.status).toBe(405);
    await sideStream.stop();
    await settle(150);
    expect(stream.ended()).toBe(false);
    await stream.stop();
  }, 30000);

  test('an unknown id becomes a side session while the agent holds the slot', async () => {
    const agent = await initSession(url(), RUNNER);
    const stream = await openGet(url(), agent);
    await settle(150);
    const stale = randomUUID();
    const first = await toolsList(stale);
    expect(first.status).toBe(200);
    expect(first.headers.get('mcp-session-id')).toBe(stale);
    await first.text();
    const again = await toolsList(stale);
    expect(again.status).toBe(200);
    await again.text();
    await settle(150);
    expect(stream.ended()).toBe(false);
    await stream.stop();
  }, 30000);

  test('many script sessions in a row never end the agent stream', async () => {
    const agent = await initSession(url(), RUNNER);
    const stream = await openGet(url(), agent);
    await settle(150);
    for (let i = 0; i < 12; i++) {
      const script = await initSession(url());
      const listed = await toolsList(script);
      expect(listed.status).toBe(200);
      await listed.text();
    }
    await settle(150);
    expect(stream.ended()).toBe(false);
    const text = `after-a-storm-${randomUUID()}`;
    publishEvent(msg(LINE, text));
    await waitFor(() => stream.raw().includes(text));
    expect(stream.raw()).toContain(text);
    await stream.stop();
  }, 30000);

  test('a new model from the Gateway page reaches the session holding the slot, only while its stream is open', async () => {
    const sessionId = await initSession(url(), RUNNER);
    expect(switchModel('openrouter:anthropic/claude-sonnet-5.5', [])).toBe(false);
    const stream = await openGet(url(), sessionId);
    await settle(150);
    expect(switchModel('openrouter:anthropic/claude-sonnet-5.5', ['openrouter:anthropic/claude-sonnet-5.5', 'claude-opus-5-5'])).toBe(true);
    expect(switchModel(null, [])).toBe(true);
    await waitFor(() => stream.raw().includes('"model":null'));
    const body = stream.raw();
    await stream.stop();
    expect(body).toContain('"method":"notifications/metro/model","params":{"model":"openrouter:anthropic/claude-sonnet-5.5","models":["openrouter:anthropic/claude-sonnet-5.5","claude-opus-5-5"]}');
    expect(body).toContain('"method":"notifications/metro/model","params":{"model":null,"models":[]}');
  }, 30000);
});
