import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { argsDigest } from '@metro-labs/http/args-digest';
import { MCP_PATHS, mcpApprovalsOf, mcpInboxOf } from '@metro-labs/http/mcp-server-protocol';
import { approvalStore } from '@metro-labs/connectors/db/mcp-approvals';
import { connectorAgents, connectorEvents, connectorSubscriptions } from '@metro-labs/connectors/db/schema';
import { reconcileSubscriptions } from '../src/subscriptions.ts';
import { startEventsServer, type FakeEventsServer } from './events-server.ts';
import { addConnector, assign, enrollAgent, headerSecret, PGLITE_START_MS, rewrite, rpc, signed, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { RoundTrips } from './round-trips.ts';
import { startVendor, type FakeVendor } from './vendor.ts';

const BOXES = 10;
const MAIL = 'email.received';
const EVENTS = 'conn0000001';
const NOTION = 'conn0000002';
const WINDOW_MS = 5000;
const SETTLE_MS = 1500;
const HOLD_MS = 15_000;

let held: TestDb;
let trips: RoundTrips;
let events: FakeEventsServer;
let tools: FakeVendor;
let copyA: TestApp;
let copyB: TestApp;
let boxes: TestAgent[] = [];
let eventCount = 0;

interface Held {
  answered: Promise<{ at: number; body: unknown }>;
  stop: () => void;
}

function hold(copy: TestApp, box: TestAgent, path: string): Held {
  const stop = new AbortController();
  const request = signed(box, path, path === MCP_PATHS.inbox ? { settled: [] } : {});
  const answered = fetch(`${copy.base}${path}`, { method: 'POST', body: request.body, headers: request.headers, signal: stop.signal })
    .then(async (res) => ({ body: (await res.json()) as unknown, at: performance.now() }))
    .catch(() => ({ body: null, at: performance.now() }));
  return { answered, stop: () => { stop.abort(); } };
}

async function queriesPerSecond(path: string): Promise<number> {
  const waiting = boxes.map((box) => hold(copyA, box, path));
  await Bun.sleep(SETTLE_MS);
  const counted = await trips.counted(WINDOW_MS);
  for (const one of waiting) one.stop();
  await Promise.all(waiting.map((one) => one.answered));
  return counted / (WINDOW_MS / 1000);
}

async function subscriptionOf(box: TestAgent): Promise<{ id: string; name: string; url: string; secret: string; previous: null; expiresAt: number; cursor: null }> {
  const row = (await held.db.select({ id: connectorSubscriptions.id }).from(connectorSubscriptions).where(eq(connectorSubscriptions.agent, box.row.agent)))[0];
  const known = [...events.subscriptions.values()].find((one) => one.url.endsWith(`/${row?.id ?? ''}`));
  if (known === undefined) throw new Error('no subscription for that box');
  return { ...known, previous: null, cursor: null };
}

async function eventLatency(waitOn: TestApp, writeOn: TestApp): Promise<number> {
  const [box] = boxes;
  if (box === undefined) throw new Error('no box');
  const waiting = hold(waitOn, box, MCP_PATHS.inbox);
  await Bun.sleep(SETTLE_MS);
  events.state.metro = writeOn.base;
  eventCount += 1;
  const written = performance.now();
  await events.deliver(await subscriptionOf(box), { eventId: `m${String(eventCount)}`, data: { messageId: 'm', from: { address: 'boss@example.com' }, subject: 'Hello', text: 'hi', senderVerified: true } });
  const { at, body } = await waiting.answered;
  expect(mcpInboxOf(body)).toHaveLength(1);
  await held.db.update(connectorEvents).set({ body: null }).where(eq(connectorEvents.id, mcpInboxOf(body)[0]?.id ?? ''));
  return at - written;
}

async function approvalLatency(write: (box: TestAgent, page: number) => Promise<void>, page: number): Promise<number> {
  const [box] = boxes;
  if (box === undefined) throw new Error('no box');
  const waiting = hold(copyA, box, MCP_PATHS.approvals);
  await Bun.sleep(SETTLE_MS);
  const written = performance.now();
  await write(box, page);
  const { at, body } = await waiting.answered;
  expect(mcpApprovalsOf(body)).toHaveLength(1);
  return at - written;
}

const otherCopyAsks = async (box: TestAgent, page: number): Promise<void> => {
  await approvalStore(() => held.db).request(box.row, { connector: NOTION, tool: 'update_page', digest: argsDigest({ page }), preview: JSON.stringify({ page }) }, Date.now());
};

const sameCopyAsks = async (box: TestAgent, page: number): Promise<void> => {
  await rpc(copyA, box.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tool_call', arguments: { calls: [{ tool: 'notion.update_page', arguments: { page_id: String(page) } }] } } });
};

beforeAll(async () => {
  held = await testDb();
  trips = new RoundTrips(held.client, 0);
  events = await startEventsServer();
  tools = await startVendor();
  await addConnector(held.db, EVENTS, 'Work mail', headerSecret('/mail'));
  await addConnector(held.db, NOTION, 'Notion', headerSecret(), { policy: JSON.stringify({ tools: { update_page: 'ask' } }) });
  boxes = [];
  for (let i = 0; i < BOXES; i += 1) {
    const box = await enrollAgent(held.db, `agent${String(i).padStart(6, '0')}`);
    await assign(held.db, EVENTS, box.row.agent);
    await assign(held.db, NOTION, box.row.agent);
    await held.db.update(connectorAgents).set({ events: JSON.stringify([MAIL]) }).where(eq(connectorAgents.agent, box.row.agent));
    boxes.push(box);
  }
  const fetchImpl = (input: string, init?: RequestInit): Promise<Response> => (input.includes('/mail') ? rewrite(events.base)(input, init) : rewrite(tools.base)(input, init));
  copyA = await startApp(trips.db, fetchImpl, { approvalHoldMs: HOLD_MS, inboxHoldMs: HOLD_MS });
  copyB = await startApp(trips.db, fetchImpl, { approvalHoldMs: HOLD_MS, inboxHoldMs: HOLD_MS });
  events.state.metro = copyA.base;
  await reconcileSubscriptions(copyA.deps);
}, PGLITE_START_MS);

afterAll(async () => {
  await copyA.close();
  await copyB.close();
  await events.close();
  await tools.close();
  await held.close();
});

describe('servers waiting on mcp.metro.box', () => {
  test('ten boxes waiting for approvals cost about one query a second', async () => {
    expect(await queriesPerSecond(MCP_PATHS.approvals)).toBeLessThanOrEqual(1.5);
  }, 30_000);

  test('ten boxes waiting for events cost about one query a second', async () => {
    expect(await queriesPerSecond(MCP_PATHS.inbox)).toBeLessThanOrEqual(1.5);
  }, 30_000);

  test('an approval reaches its box at once from this copy, and within about a second from the other', async () => {
    expect(await approvalLatency(sameCopyAsks, 1)).toBeLessThan(500);
    expect(await approvalLatency(otherCopyAsks, 2)).toBeLessThan(1700);
  }, 30_000);

  test('an event reaches its box at once from this copy, and within about a second from the other', async () => {
    expect(await eventLatency(copyA, copyA)).toBeLessThan(500);
    expect(await eventLatency(copyA, copyB)).toBeLessThan(1700);
  }, 30_000);
});
