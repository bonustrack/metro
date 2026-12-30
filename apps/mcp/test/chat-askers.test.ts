import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { and, eq, sql } from 'drizzle-orm';
import { MCP_PATHS, mcpApprovalsOf, type McpApproval } from '@metro-labs/http/mcp-server-protocol';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { memberships } from '@metro-labs/connectors/db/member-schema';
import { connectorAgents, pushOutbox } from '@metro-labs/connectors/db/schema';
import { addConnector, assign, enrollAgent, headerSecret, OWNER, PGLITE_START_MS, rewrite, rpc, signed, startApp, STRANGER, testDb, texts, type CallAnswer, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { BOSS, grant, PLAIN, SALES, SEATS, seedPeople, toEveryone, toMember, toSales } from './member-fixture.ts';
import { startVendor, type FakeVendor } from './vendor.ts';

const NOTION = 'conn0000001';
const LINEAR = 'conn0000002';
const HIDDEN = 'conn0000003';
const GONE = 'user_01NOLONGERHERE';

let held: TestDb;
let vendor: FakeVendor;
let app: TestApp;
let agent: TestAgent;

const chatMeta = (users: unknown): Record<string, unknown> => ({ 'box.metro/chat': { users } });

async function call(name: string, args: unknown, meta?: Record<string, unknown>): Promise<CallAnswer> {
  const params = { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) };
  return ((await (await rpc(app, agent.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params })).json()) as { result: CallAnswer }).result;
}

const listedIn = async (meta?: Record<string, unknown>): Promise<string[]> => ((await call('list_connectors', {}, meta)).structuredContent?.connectors as { key: string }[]).map((connector) => connector.key);
const run = async (tool: string, meta?: Record<string, unknown>, args: Record<string, unknown> = { query: 'x' }): Promise<string> => texts(await call('tool_call', { calls: [{ tool, arguments: args }] }, meta)).join('\n');
const found = async (query: string, meta?: Record<string, unknown>): Promise<string[]> => ((await call('tool_search', { query }, meta)).structuredContent?.tools as { name: string }[]).map((tool) => tool.name);
const approvalOf = (text: string): string => /\(approval ([a-km-z]{5})\)/.exec(text)?.[1] ?? '';

async function relayed(): Promise<McpApproval[]> {
  const request = signed(agent, MCP_PATHS.approvals, {});
  return mcpApprovalsOf(await (await fetch(`${app.base}${MCP_PATHS.approvals}`, { method: 'POST', body: request.body, headers: request.headers })).json());
}

async function queuedFor(id: string): Promise<(typeof pushOutbox.$inferSelect) | undefined> {
  for (let i = 0; i < 200; i += 1) {
    const row = (await held.db.select().from(pushOutbox).where(eq(pushOutbox.approval, id)))[0];
    if (row !== undefined) return row;
    await Bun.sleep(10);
  }
  return undefined;
}

beforeAll(async () => {
  held = await testDb();
  vendor = await startVendor();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  vendor.calls.length = 0;
  await seedPeople(held.db);
  agent = await enrollAgent(held.db, 'agent000001');
  await grant(held.db, { agent: agent.row.agent }, toEveryone);
  await addConnector(held.db, NOTION, 'Notion', headerSecret(), { policy: JSON.stringify({ tools: { delete_page: 'deny', update_page: 'ask' } }) });
  await addConnector(held.db, LINEAR, 'Linear', headerSecret(), { policy: JSON.stringify({ tools: { delete_page: 'ask' } }) });
  await addConnector(held.db, HIDDEN, 'Hidden', headerSecret());
  for (const connector of [NOTION, LINEAR, HIDDEN]) await assign(held.db, connector, agent.row.agent);
  await grant(held.db, { connector: NOTION }, toEveryone, '{}');
  await grant(held.db, { connector: LINEAR }, toSales, '{}');
  app = await startApp(held.db, rewrite(vendor.base));
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await vendor.close();
  await held.close();
});

describe('a chat call uses only what every person it answers is allowed', () => {
  test('an asker allowed a connector through a role uses it in that chat, and nothing else', async () => {
    expect(await listedIn(chatMeta([SALES]))).toEqual(['linear', 'notion']);
    expect(await run('linear.search', chatMeta([SALES]))).toContain('[1] linear.search');
    expect(vendor.calls.map((made) => made.tool)).toEqual(['search']);
    expect(await listedIn(chatMeta([PLAIN]))).toEqual(['notion']);
  });

  test('a second asker without it hides it from tool_search and tool_call refuses it as not found, never reaching it', async () => {
    const both = chatMeta([SALES, PLAIN]);
    expect(await found('select:linear.search,notion.search', both)).toEqual(['notion.search']);
    expect(await listedIn(both)).toEqual(['notion']);
    const refused = await run('linear.search', both);
    expect(refused).toContain('not_found: No connector named "linear" is available to this agent in this chat. The connectors this agent may use in this chat: notion. Closest: notion.search.');
    expect(await run('nothing.search', both)).toContain('not_found: No connector named "nothing" is available to this agent in this chat.');
    expect(vendor.calls).toEqual([]);
  });

  test('an admin asker restricts nothing, and a member beside them still does', async () => {
    expect(await listedIn(chatMeta([BOSS]))).toEqual(['hidden', 'linear', 'notion']);
    expect(await run('hidden.search', chatMeta([BOSS]))).toContain('[1] hidden.search');
    expect(await listedIn(chatMeta([BOSS, SALES]))).toEqual(['linear', 'notion']);
  });

  test('someone who is no longer a member allows nothing, even beside an admin', async () => {
    await held.db.delete(memberships).where(and(eq(memberships.id, SEATS[PLAIN] ?? ''), eq(memberships.organization, OWNER)));
    for (const users of [[PLAIN], [GONE], [BOSS, GONE]]) expect(await listedIn(chatMeta(users))).toEqual([]);
    expect(await run('notion.search', chatMeta([GONE]))).toContain('not_found: No connector named "notion" is available to this agent in this chat. This agent may use no connector in this chat');
    expect(vendor.calls).toEqual([]);
  });

  test('a guest who writes in a chat of the organization uses what Everyone was granted, and nothing once they only read or left the chat', async () => {
    const GUEST = 'user_01OUTSIDEGUEST';
    const chat = async (id: string, owner: string): Promise<void> => {
      await held.db.execute(sql`INSERT INTO chats (id, owner, agent, created_by, title, created_at, updated_at) VALUES (${id}, ${owner}, ${agent.row.agent}, ${BOSS}, 'sealed', 0, 0)`);
    };
    const seat = async (id: string, access: string, guest: boolean): Promise<void> => {
      await held.db.execute(sql`INSERT INTO chat_members (chat, user_id, added_by, added_at, access, guest) VALUES (${id}, ${GUEST}, ${BOSS}, 0, ${access}, ${guest}) ON CONFLICT (chat, user_id) DO UPDATE SET access = ${access}, guest = ${guest}`);
    };
    await chat('chat0000001', OWNER);
    expect(await listedIn(chatMeta([GUEST]))).toEqual([]);
    await seat('chat0000001', 'read', true);
    expect(await listedIn(chatMeta([GUEST]))).toEqual([]);
    await seat('chat0000001', 'write', false);
    expect(await listedIn(chatMeta([GUEST]))).toEqual([]);
    await seat('chat0000001', 'write', true);
    expect(await listedIn(chatMeta([GUEST]))).toEqual(['notion']);
    expect(await run('notion.search', chatMeta([GUEST]))).toContain('[1] notion.search');
    expect(await run('linear.search', chatMeta([GUEST]))).toContain('not_found: No connector named "linear" is available to this agent in this chat.');
    expect(await found('select:linear.search,notion.search,hidden.search', chatMeta([GUEST]))).toEqual(['notion.search']);
    for (const users of [[SALES, GUEST], [BOSS, GUEST], [GUEST, PLAIN]]) expect(await listedIn(chatMeta(users))).toEqual(['notion']);
    expect(await listedIn(chatMeta([GUEST, GONE]))).toEqual([]);
    expect(await run('notion.update_page', chatMeta([GUEST]), { page_id: 'p1' })).toContain('needs_approval');
    await held.db.execute(sql`DELETE FROM chat_members WHERE user_id = ${GUEST}`);
    expect(await listedIn(chatMeta([GUEST]))).toEqual([]);
    await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${STRANGER}, 'stranger', 'now', 'now') ON CONFLICT DO NOTHING`);
    await held.db.execute(sql`UPDATE chats SET owner = ${STRANGER} WHERE id = 'chat0000001'`);
    await seat('chat0000001', 'write', true);
    expect(await listedIn(chatMeta([GUEST]))).toEqual([]);
  });

  test("the policy is the askers' strictest, then the agent's, then the connector's own: an asker's Ask beats the agent's Allow", async () => {
    await grant(held.db, { connector: HIDDEN }, toMember(PLAIN), JSON.stringify({ write: 'ask' }));
    await grant(held.db, { connector: HIDDEN }, toSales, '{}');
    expect(await run('hidden.update_page', undefined, { page_id: 'p1' })).toContain('[1] hidden.update_page');
    expect(await run('hidden.update_page', chatMeta([SALES]), { page_id: 'p2' })).toContain('[1] hidden.update_page');
    expect(await run('hidden.update_page', chatMeta([PLAIN, SALES]), { page_id: 'p3' })).toContain('needs_approval');
    expect(await run('hidden.update_page', chatMeta([BOSS, PLAIN]), { page_id: 'p4' })).toContain('needs_approval');
    await held.db.update(memberships).set({ role: 'admin' }).where(eq(memberships.id, SEATS[PLAIN] ?? ''));
    expect(await run('hidden.update_page', chatMeta([PLAIN]), { page_id: 'p5' })).toContain('[1] hidden.update_page');
    expect(vendor.calls.map((made) => JSON.stringify(made.arguments))).toEqual(['p1', 'p2', 'p5'].map((page) => JSON.stringify({ page_id: page })));
    expect(await run('notion.delete_page', chatMeta([BOSS]), {})).toContain('blocked: Blocked by the owner');
  });

  test("an asker's Allow never loosens the agent's own assignment", async () => {
    await held.db.update(connectorAgents).set({ policy: JSON.stringify({ write: 'deny' }) }).where(eq(connectorAgents.connector, LINEAR));
    expect(await run('linear.update_page', chatMeta([SALES]), { page_id: 'p1' })).toContain('blocked: Blocked by the owner');
    expect(await run('linear.search', chatMeta([SALES]))).toContain('[1] linear.search');
    expect(vendor.calls.map((made) => made.tool)).toEqual(['search']);
  });

  test('a call without askers is the agent session, unchanged; an empty or malformed asker list may use nothing', async () => {
    expect(await listedIn()).toEqual(['hidden', 'linear', 'notion']);
    for (const users of [[], ['../x'], [PLAIN, 7], PLAIN, Array.from({ length: 21 }, (_, i) => `user_0${String(i)}`)]) expect(await listedIn(chatMeta(users))).toEqual([]);
    expect(await listedIn({ 'box.metro/chat': 'nope' })).toEqual([]);
    expect(await run('hidden.search')).toContain('[1] hidden.search');
  });

  test('an access key of the agent cannot name askers', async () => {
    const made = await createAgentToken(held.db, { owner: OWNER, agent: 'agent000001', label: 'Laptop', createdBy: 'user_01TEST', now: Date.now() });
    const params = { name: 'list_connectors', arguments: {}, _meta: chatMeta([PLAIN]) };
    const answer = ((await (await rpc(app, made.token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params })).json()) as { result: CallAnswer }).result;
    expect((answer.structuredContent?.connectors as { key: string }[]).map((connector) => connector.key)).toEqual(['hidden', 'linear', 'notion']);
  });
});

describe('who an approval goes to', () => {
  test('a chat approval names its askers, a session approval the members allowed and every admin, or every member when Everyone is allowed', async () => {
    await grant(held.db, { connector: HIDDEN }, toMember(PLAIN), JSON.stringify({ write: 'ask' }));
    const chat = approvalOf(await run('hidden.update_page', chatMeta([PLAIN]), { page_id: 'c1' }));
    const sales = approvalOf(await run('linear.delete_page', undefined, {}));
    const everyone = approvalOf(await run('notion.update_page', undefined, { page_id: 's1' }));
    expect((await queuedFor(chat))?.audience).toBe(JSON.stringify([PLAIN]));
    expect((await queuedFor(sales))?.audience).toBe(JSON.stringify([BOSS, SALES]));
    expect((await queuedFor(everyone))?.audience).toBeNull();
    const audiences = Object.fromEntries((await relayed()).map((approval) => [approval.id, approval.audience]));
    expect(audiences).toEqual({ [chat]: [PLAIN], [sales]: [BOSS, SALES], [everyone]: null });
  });

  test('the relay follows the grants of now: someone no longer allowed drops out, and nobody joins a waiting approval', async () => {
    await grant(held.db, { connector: HIDDEN }, toMember(PLAIN), JSON.stringify({ write: 'ask' }));
    const chat = approvalOf(await run('hidden.update_page', chatMeta([PLAIN]), { page_id: 'c2' }));
    const sales = approvalOf(await run('linear.delete_page', undefined, {}));
    await queuedFor(chat);
    await queuedFor(sales);
    await held.client.query(`DELETE FROM item_grants WHERE connector = '${HIDDEN}'`);
    await grant(held.db, { connector: LINEAR }, toEveryone, '{}');
    const audiences = Object.fromEntries((await relayed()).map((approval) => [approval.id, approval.audience]));
    expect(audiences).toEqual({ [chat]: [], [sales]: [BOSS, SALES] });
  });
});
