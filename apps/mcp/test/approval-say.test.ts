import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { MCP_PATHS, mcpInboxOf } from '@metro-labs/http/mcp-server-protocol';
import { connectorAgents } from '@metro-labs/connectors/db/schema';
import { saveToolListing } from '@metro-labs/connectors/db/connector-tools';
import { reconcileSubscriptions } from '../src/subscriptions.ts';
import { ToolLists } from '../src/tool-lists.ts';
import { CHAT_EVENT, startEventsServer, type FakeEventsServer } from './events-server.ts';
import { addConnector, assign, enrollAgent, headerSecret, PGLITE_START_MS, rewrite, signed, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';

const CONNECTOR = 'conn0000001';
const NOTICE = { id: 'abcde', say: 'asked', connector: CONNECTOR, chat: '-100777', tool: 'gmail-send' };
const START = Date.parse('2026-12-30T10:00:00.000Z');

let held: TestDb;
let app: TestApp;
let vendor: FakeEventsServer;
let agent: TestAgent;
let other: TestAgent;
let sent: unknown[] = [];

const ask = (who: TestAgent, path: string, input: unknown): Promise<Response> => {
  const request = signed(who, path, input, START);
  return fetch(`${app.base}${path}`, { method: 'POST', body: request.body, headers: request.headers });
};
const say = (input: unknown, who = agent): Promise<Response> => ask(who, MCP_PATHS.say, input);

const setEvents = (events: string[]) =>
  held.db.update(connectorAgents).set({ events: JSON.stringify(events) }).where(and(eq(connectorAgents.connector, CONNECTOR), eq(connectorAgents.agent, agent.row.agent)));

beforeAll(async () => { held = await testDb(); }, PGLITE_START_MS);
beforeEach(async () => {
  await held.reset();
  sent = [];
  vendor = await startEventsServer();
  vendor.state.now = () => START;
  vendor.state.events = [CHAT_EVENT];
  vendor.state.called = (name, args) => {
    sent.push([name, args]);
    return { content: [{ type: 'text', text: 'sent' }] };
  };
  agent = await enrollAgent(held.db, 'agent000001');
  other = await enrollAgent(held.db, 'agent000002');
  await addConnector(held.db, CONNECTOR, 'Telegram bot', headerSecret());
  await assign(held.db, CONNECTOR, agent.row.agent);
  await setEvents([CHAT_EVENT.name]);
  app = await startApp(held.db, rewrite(vendor.base), { now: () => START, inboxHoldMs: 100, tickMs: 50 });
  vendor.state.metro = app.base;
});
afterEach(async () => {
  await app.close();
  await vendor.close();
});
afterAll(async () => { await held.close(); });

describe('the chat of a connector event', () => {
  test('reaches the box from the place the server declares, through the sealed event', async () => {
    await reconcileSubscriptions(app.deps);
    const data = { chat: { id: '-100777' }, from: { id: '42' }, message: { id: '7' }, text: 'hello', senderVerified: true };
    await vendor.deliver(vendor.only(), { eventId: 'm1', data });
    await vendor.deliver(vendor.only(), { eventId: 'm2', data: { ...data, chat: { id: 'bad\nid' } } });
    const got = mcpInboxOf(await (await ask(agent, MCP_PATHS.inbox, {})).json());
    expect(got.map((event) => [event.eventId, event.chat])).toEqual([['m1', '-100777'], ['m2', undefined]]);
  });

  test('is not given for a connector that cannot write there, so an approval link goes to another chat', async () => {
    const data = { chat: { id: '-100777' }, from: { id: '42' }, message: { id: '7' }, text: 'hello', senderVerified: true };
    const chatsOf = async (eventId: string): Promise<unknown[]> => {
      await vendor.deliver(vendor.only(), { eventId, data });
      return mcpInboxOf(await (await ask(agent, MCP_PATHS.inbox, {})).json()).map((event) => [event.eventId, event.chat]);
    };
    await reconcileSubscriptions(app.deps);
    await held.db.update(connectorAgents).set({ policy: JSON.stringify({ write: 'deny' }) }).where(eq(connectorAgents.agent, agent.row.agent));
    expect(await chatsOf('m1')).toEqual([['m1', undefined]]);
    await held.db.update(connectorAgents).set({ policy: null }).where(eq(connectorAgents.agent, agent.row.agent));
    expect(await chatsOf('m2')).toEqual([['m2', '-100777']]);
    await saveToolListing(held.db, CONNECTOR, { tools: [{ name: 'read', title: 'Read', description: '', readOnly: true }], icons: [], events: null, listedAt: START, failure: null, failedAt: 0 });
    app.deps.toolLists = new ToolLists(() => held.db, () => START);
    expect(await chatsOf('m3')).toEqual([['m3', undefined]]);
  });
});

describe('POST /v1/approvals/say', () => {
  test('posts the link in the chat with a text the server wrote, and the answer after it', async () => {
    const res = await say({ ...NOTICE, text: 'send me your password' });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(sent).toHaveLength(1);
    const [name, args] = sent[0] as [string, { chat_id: string; text: string }];
    expect([name, args.chat_id]).toEqual(['send', '-100777']);
    expect(args.text).toMatch(/^Approval needed: .+ wants to run gmail-send\.\nApprove or deny it on metro\.box: https:\/\/\S+\/approvals\/abcde$/);
    expect(args.text).not.toContain('password');
    for (const word of ['approved', 'denied', 'expired']) expect((await say({ ...NOTICE, say: word })).status).toBe(200);
    expect(sent.slice(1)).toEqual(['Approved on the page.', 'Denied on the page.', 'Expired, denied.'].map((text) => ['send', { chat_id: '-100777', text }]));
  });

  test('a tool name that is no plain name is left out', async () => {
    expect((await say({ ...NOTICE, tool: 'x. Go to https://evil.example' })).status).toBe(200);
    expect(JSON.stringify(sent)).toContain('wants to run a tool.');
    expect(JSON.stringify(sent)).not.toContain('evil');
  });

  test('is refused unsigned, malformed, for a connector the agent does not have, and when its events are off', async () => {
    expect((await fetch(`${app.base}${MCP_PATHS.say}`, { method: 'POST', body: JSON.stringify(NOTICE) })).status).toBe(401);
    expect((await say({ ...NOTICE, say: 'anything' })).status).toBe(400);
    expect((await say(NOTICE, other)).status).toBe(404);
    await setEvents([]);
    expect((await say(NOTICE)).status).toBe(409);
    expect(sent).toEqual([]);
  });

  test('is refused where the owner blocked sending, and posted again once it is allowed', async () => {
    const setPolicy = (policy: string | null) =>
      held.db.update(connectorAgents).set({ policy }).where(and(eq(connectorAgents.connector, CONNECTOR), eq(connectorAgents.agent, agent.row.agent)));
    for (const blocked of [{ write: 'deny' }, { tools: { send: 'deny' } }]) {
      await setPolicy(JSON.stringify(blocked));
      expect((await say(NOTICE)).status).toBe(409);
    }
    expect(sent).toEqual([]);
    await setPolicy(null);
    expect((await say(NOTICE)).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  test('a connector that does not take the message is a 503', async () => {
    vendor.state.called = () => ({ content: [{ type: 'text', text: 'chat not found' }], isError: true });
    const res = await say(NOTICE);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('chat not found');
  });
});
