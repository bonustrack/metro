import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { answerPersonApproval } from '@metro-labs/connectors/db/mcp-approvals';
import type { McpCallRow } from '@metro-labs/connectors/db/mcp-calls';
import { memberships } from '@metro-labs/connectors/db/member-schema';
import { revokeMemberToken } from '@metro-labs/connectors/db/member-tokens';
import { itemBlocks, itemGrants } from '@metro-labs/connectors/db/role-schema';
import { mcpApprovals, mcpCalls, memberTokens, pushOutbox } from '@metro-labs/connectors/db/schema';
import { MEMORY_METHOD, RULES_METHOD } from '@metro-labs/http/mcp-server-protocol';
import { MEMBER_INSTRUCTIONS } from '../src/tools.ts';
import { addConnector, callTool, headerSecret, OWNER, PGLITE_START_MS, rewrite, rpc, startApp, testDb, texts, type TestApp, type TestDb } from './helpers.ts';
import { AT, BOSS, grant, memberKey, PLAIN, SALES, SEATS, seedPeople, toEveryone, toMember, toSales } from './member-fixture.ts';
import { startVendor, type FakeVendor } from './vendor.ts';

const NOTION = 'conn0000001';
const LINEAR = 'conn0000002';
const HIDDEN = 'conn0000003';

let held: TestDb;
let vendor: FakeVendor;
let app: TestApp;
let keys: Record<string, { key: string; id: string }> = {};

const keyOf = (user: string): string => keys[user]?.key ?? '';
const run = (user: string, calls: unknown[]) => callTool(app, keyOf(user), 'tool_call', { calls });
const listed = async (user: string): Promise<string[]> => {
  const answer = await callTool(app, keyOf(user), 'list_connectors', {});
  return ((answer.structuredContent?.connectors ?? []) as { key: string }[]).map((connector) => connector.key);
};
const approvalOf = (text: string): string => /\(approval ([a-km-z]{5})\)/.exec(text)?.[1] ?? '';

async function callRows(count: number): Promise<McpCallRow[]> {
  for (let i = 0; i < 200; i += 1) {
    const rows = await held.db.select().from(mcpCalls);
    if (rows.length >= count) return rows;
    await Bun.sleep(10);
  }
  return held.db.select().from(mcpCalls);
}

beforeAll(async () => {
  held = await testDb();
  vendor = await startVendor();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  vendor.calls.length = 0;
  await seedPeople(held.db);
  await addConnector(held.db, NOTION, 'Notion', headerSecret(), { policy: JSON.stringify({ tools: { delete_page: 'deny' } }) });
  await addConnector(held.db, LINEAR, 'Linear', headerSecret());
  await addConnector(held.db, HIDDEN, 'Hidden', headerSecret());
  await grant(held.db, { connector: NOTION }, toEveryone, '{}');
  await grant(held.db, { connector: LINEAR }, toSales, JSON.stringify({ write: 'deny' }));
  await grant(held.db, { connector: LINEAR }, toMember(SALES), JSON.stringify({ write: 'ask' }));
  keys = { [BOSS]: await memberKey(held.db, BOSS), [PLAIN]: await memberKey(held.db, PLAIN), [SALES]: await memberKey(held.db, SALES) };
  app = await startApp(held.db, rewrite(vendor.base));
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await vendor.close();
  await held.close();
});

describe('a member key on mcp.metro.box', () => {
  test('initialize speaks to the person, the tools are the connector and skill tools, and the agent-only methods refuse it', async () => {
    const init = (await (await rpc(app, keyOf(PLAIN), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json()) as { result: { instructions: string } };
    expect(init.result.instructions).toBe(MEMBER_INSTRUCTIONS);
    const list = (await (await rpc(app, keyOf(PLAIN), { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()) as { result: { tools: { name: string; description: string }[] } };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill', 'skill_file']);
    const described = Object.fromEntries(list.result.tools.map((tool) => [tool.name, tool.description]));
    expect(described.tool_search).toContain('Search the tools of every connector your organization shares with you');
    expect(described.tool_search).toContain('The connectors shared with you: notion.');
    expect(described.tool_call).toContain('it runs with your own access, so it waits for your approval on metro.box');
    expect(described.list_connectors).toStartWith('List the connectors shared with you');
    expect(described.skill).toStartWith('Load one of the skills your organization shares with you');
    expect(described.skill_file).toStartWith('Read one file of a skill shared with you');
    for (const text of Object.values(described)) expect(text.split('\nstage:')[0]).not.toContain('this agent');
    for (const method of [RULES_METHOD, MEMORY_METHOD]) {
      const refused = (await (await rpc(app, keyOf(PLAIN), { jsonrpc: '2.0', id: 3, method })).json()) as { error?: { code: number } };
      expect(refused.error?.code).toBe(-32601);
    }
  });

  test('each person reaches only the connectors shared with them, and an admin reaches every one without a grant', async () => {
    expect(await listed(PLAIN)).toEqual(['notion']);
    expect(await listed(SALES)).toEqual(['linear', 'notion']);
    expect(await listed(BOSS)).toEqual(['hidden', 'linear', 'notion']);
  });

  test('a connector not shared answers not found, the same as one that does not exist, and is never reached', async () => {
    const hidden = texts(await run(PLAIN, [{ tool: 'hidden.search', arguments: { query: 'x' } }])).join('\n');
    const missing = texts(await run(PLAIN, [{ tool: 'nothing.search', arguments: { query: 'x' } }])).join('\n');
    expect(hidden).toContain('not_found: No connector named "hidden" is shared with you.');
    expect(missing).toContain('not_found: No connector named "nothing" is shared with you.');
    expect(vendor.calls).toEqual([]);
  });

  test("the connector's own rule stays stricter than any grant, for members and admins", async () => {
    const found = await callTool(app, keyOf(PLAIN), 'tool_search', { query: 'select:notion.delete_page,notion.search' });
    expect(((found.structuredContent?.tools ?? []) as { name: string }[]).map((tool) => tool.name)).toEqual(['notion.search']);
    for (const user of [PLAIN, BOSS]) expect(texts(await run(user, [{ tool: 'notion.delete_page', arguments: {} }])).join('\n')).toContain("blocked: Blocked by your organization's policy for notion (delete_page).");
    expect(vendor.calls).toEqual([]);
  });

  test('several grants of one connector: the most open wins, and the Ask waits for that person on their own access page', async () => {
    const read = await run(SALES, [{ tool: 'linear.search', arguments: { query: 'x' } }]);
    expect(read.isError).toBeUndefined();
    const asked = texts(await run(SALES, [{ tool: 'linear.update_page', arguments: { page_id: 'p1' } }])).join('\n');
    const id = approvalOf(asked);
    expect(asked).toContain(`https://metro.box/#/acme/access/approvals/${id}`);
    expect(asked).toContain('runs with your own access, so it needs your approval first');
    expect(asked).not.toContain('this agent');
    const [row] = await held.db.select().from(mcpApprovals).where(eq(mcpApprovals.id, id));
    expect(row).toMatchObject({ owner: OWNER, agent: null, userId: SALES, connector: LINEAR, tool: 'update_page', state: 'pending', origin: 'key', token: keys[SALES]?.id });
    expect(await answerPersonApproval(held.db, { owner: OWNER, user: PLAIN }, id, 'allow', Date.now())).toBe(false);
    expect(await answerPersonApproval(held.db, { owner: OWNER, user: SALES }, id, 'allow', Date.now())).toBe(true);
    const again = await run(SALES, [{ tool: 'linear.update_page', arguments: { page_id: 'p1' }, approval: id }]);
    expect(again.isError).toBeUndefined();
    expect(vendor.calls.map((call) => call.tool)).toEqual(['search', 'update_page']);
    expect((await held.db.select().from(mcpApprovals).where(eq(mcpApprovals.id, id)))[0]?.state).toBe('used');
  });

  test('the Ask queues a phone notification for that person only, with the link to their own access page', async () => {
    const id = approvalOf(texts(await run(SALES, [{ tool: 'linear.update_page', arguments: { page_id: 'p1' } }])).join('\n'));
    let queued: (typeof pushOutbox.$inferSelect)[] = [];
    for (let i = 0; i < 200 && queued.length === 0; i += 1) {
      queued = await held.db.select().from(pushOutbox);
      if (queued.length === 0) await Bun.sleep(10);
    }
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ agent: null, userId: SALES, approval: id, audience: JSON.stringify([SALES]), url: `https://metro.box/#/${OWNER}/access/approvals/${id}`, title: 'Your own access needs your approval' });
    expect(queued[0]?.body).toContain('on Linear');
  });

  test('every call is logged with the person and a readable name, never an agent', async () => {
    await run(PLAIN, [{ tool: 'notion.search', arguments: { query: 'x' } }]);
    await run(BOSS, [{ tool: 'hidden.search', arguments: { query: 'x' } }]);
    const rows = (await callRows(2)).sort((a, b) => (a.connectorKey < b.connectorKey ? -1 : 1));
    expect(rows.map((row) => ({ agent: row.agent, userId: row.userId, agentName: row.agentName, connector: row.connector, outcome: row.outcome }))).toEqual([
      { agent: null, userId: BOSS, agentName: 'Bea Boss', connector: HIDDEN, outcome: 'ok' },
      { agent: null, userId: PLAIN, agentName: 'plain@acme.test', connector: NOTION, outcome: 'ok' },
    ]);
    let used: number | null = null;
    for (let i = 0; i < 200 && used === null; i += 1) {
      used = (await held.db.select({ at: memberTokens.lastUsedAt }).from(memberTokens).where(eq(memberTokens.id, keys[PLAIN]?.id ?? '')))[0]?.at ?? null;
      if (used === null) await Bun.sleep(10);
    }
    expect(used).not.toBeNull();
  });

  test('grants are read on every call: a removed grant hides the connector at once', async () => {
    expect(await listed(PLAIN)).toEqual(['notion']);
    await held.db.delete(itemGrants).where(eq(itemGrants.connector, NOTION));
    expect(await listed(PLAIN)).toEqual([]);
    expect(texts(await run(PLAIN, [{ tool: 'notion.search', arguments: { query: 'x' } }])).join('\n')).toContain('not_found');
  });

  test('a connector turned off for one person is gone from their own tools at once, and stays for the others', async () => {
    expect(await listed(SALES)).toContain('notion');
    await held.db.insert(itemBlocks).values({ id: 'block000001', owner: OWNER, connector: NOTION, member: SEATS[PLAIN] ?? '', createdAt: AT });
    expect(await listed(PLAIN)).toEqual([]);
    expect(texts(await run(PLAIN, [{ tool: 'notion.search', arguments: { query: 'x' } }])).join('\n')).toContain('not_found');
    expect(await listed(SALES)).toContain('notion');
  });

  test('a revoked key, a removed member and a key for memory only are refused the connectors', async () => {
    await revokeMemberToken(held.db, OWNER, SEATS[PLAIN] ?? '', keys[PLAIN]?.id ?? '', Date.now());
    expect((await rpc(app, keyOf(PLAIN), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    await held.db.delete(memberships).where(and(eq(memberships.id, SEATS[SALES] ?? ''), eq(memberships.organization, OWNER)));
    expect((await rpc(app, keyOf(SALES), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    const memoryOnly = await memberKey(held.db, BOSS, ['memory']);
    const refused = (await (await rpc(app, memoryOnly.key, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'tool_search', arguments: { query: 'x' } } })).json()) as { error?: { message: string } };
    expect(refused.error?.message).toContain('Unknown tool: tool_search');
  });
});
