import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { connectorDeliveryStore, type ConnectorCaller } from '@metro-labs/connectors/db/connector-delivery';
import { answerPersonApproval } from '@metro-labs/connectors/db/mcp-approvals';
import { mcpApprovals } from '@metro-labs/connectors/db/schema';
import { MemoryService } from '../src/memory-store.ts';
import { MEMBER_INSTRUCTIONS } from '../src/tools.ts';
import { addConnector, callTool, headerSecret, MASTER, OWNER, PGLITE_START_MS, rpc, startApp, testDb, texts, type TestApp, type TestDb } from './helpers.ts';
import { addStore } from './memory-collections-fixture.ts';
import { ok, refused, text, memory } from './memory-fixture.ts';
import { AT, grant, memberKey, PLAIN, seedPeople, toEveryone, toMember } from './member-fixture.ts';
import { addSkill, callSkill, manifest, textOf } from './skills-fixture.ts';

const HANDBOOK = 'store000001';
const CLIENTS = 'store000002';
const NOTES = 'store000003';
const NOTION = 'conn0000001';

let held: TestDb;
let app: TestApp;
let plain = '';
let plainId = '';

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const approvalIn = (said: string): string => /\(approval ([a-km-z]{5})\)/.exec(said)?.[1] ?? '';

const callText = async (calls: unknown[]): Promise<string> => texts(await callTool(app, plain, 'tool_call', { calls })).join('\n');

const denyOwnAsk = (id: string): Promise<boolean> => answerPersonApproval(held.db, { owner: OWNER, user: PLAIN }, id, 'deny', AT);

const ID_LETTERS = 'abcdefghijkmnopqrstuvwxyz';

async function fillWaiting(): Promise<void> {
  const rows = Array.from({ length: 50 }, (_, n) => ({ id: `wqx${ID_LETTERS.charAt(Math.floor(n / 25))}${ID_LETTERS.charAt(n % 25)}`, owner: OWNER, agent: null, userId: PLAIN, connector: NOTION, tool: 'update_page', argsDigest: `waiting${String(n)}`, preview: '', state: 'pending', requestedAt: AT, origin: 'key', token: plainId }));
  await held.db.insert(mcpApprovals).values(rows);
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await seedPeople(held.db);
  await addStore(held.db, HANDBOOK, 'handbook', 'Handbook');
  await addStore(held.db, CLIENTS, 'clients', 'Clients');
  await addStore(held.db, NOTES, 'notes', 'Notes');
  await grant(held.db, { store: HANDBOOK }, toEveryone, '{}');
  await grant(held.db, { store: NOTES }, toMember(PLAIN), JSON.stringify({ write: 'ask' }));
  ({ key: plain, id: plainId } = await memberKey(held.db, PLAIN, ['connectors', 'memory']));
  app = await startApp(held.db, noFetch, { now: () => AT });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe("words for a person's own key", () => {
  test('the instructions speak to the person, never about this agent', () => {
    expect(MEMBER_INSTRUCTIONS).toStartWith('This server runs, with your own access, the tools of the connectors your organization shares with you');
    expect(MEMBER_INSTRUCTIONS).not.toContain('this agent');
    expect(MEMBER_INSTRUCTIONS).not.toContain('this key belongs to');
  });

  test('a collection not shared, a rename across collections and an Ask are in words for the person', async () => {
    expect(await refused(app, plain, { command: 'view', path: '/memories/collections/clients/MEMORY.md' })).toStartWith('Error: /memories/collections/clients is not a collection shared with you.');
    await ok(app, plain, { command: 'create', path: '/memories/collections/handbook/a.md', file_text: 'x' });
    const across = await refused(app, plain, { command: 'rename', old_path: '/memories/collections/handbook/a.md', new_path: '/memories/collections/notes/a.md' });
    expect(across).toStartWith('Error: rename moves a note within one collection.');
    expect(across).not.toContain('this agent');
    const asked = text(await memory(app, plain, { command: 'create', path: '/memories/collections/notes/b.md', file_text: 'x' }));
    expect(asked).toContain('runs with your own access, so it needs your approval first');
    expect(asked).not.toContain('this key belongs to');
  });

  test('a skill not shared names the skills that are', async () => {
    await addSkill(held.db, { id: 'skill000001', name: 'shared-skill', files: [{ path: 'SKILL.md', bytes: manifest('shared-skill') }], agents: [] });
    await grant(held.db, { skill: 'skill000001' }, toEveryone);
    const answer = await callSkill(app, plain, 'skill', { name: 'secret-skill' });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toStartWith('No skill named secret-skill is shared with you. The skills shared with you: ');
    expect(textOf(answer)).toContain('shared-skill');
  });

  test('the memory rate limit speaks to the person', async () => {
    await app.close();
    app = await startApp(held.db, noFetch, { now: () => AT, memory: new MemoryService(() => held.db, MASTER, () => AT, { rates: { read: 1, write: 1 } }) });
    await ok(app, plain, { command: 'view', path: '/memories' });
    expect(await refused(app, plain, { command: 'view', path: '/memories' })).toBe('Error: you used memory for more than 1 reads in the last minute on this server. Wait a minute, then try again.');
    await ok(app, plain, { command: 'create', path: '/memories/collections/handbook/a.md', file_text: 'a' });
    expect(await refused(app, plain, { command: 'create', path: '/memories/collections/handbook/b.md', file_text: 'b' })).toBe('Error: you used memory for more than 1 writes in the last minute on this server. Wait a minute, then try again.');
  });

  test('an unknown tool names the skill tools in words for the person', async () => {
    const answer = (await (await rpc(app, plain, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope', arguments: {} } })).json()) as { error?: { message: string } };
    expect(answer.error?.message).toBe('Unknown tool: nope. This server has tool_search, tool_call and list_connectors, and skill and skill_file when skills are shared with you.');
  });

  test('a connector taken away while a call runs is no longer shared with you', async () => {
    await addConnector(held.db, NOTION, 'Notion', headerSecret());
    await grant(held.db, { connector: NOTION }, toEveryone, '{}');
    const real = connectorDeliveryStore(() => held.db);
    let reads = 0;
    const assigned = async (identity: ConnectorCaller): ReturnType<typeof real.assigned> => {
      reads += 1;
      const rows = await real.assigned(identity);
      return reads === 1 ? rows : rows.filter((row) => row.connector.id !== NOTION);
    };
    await app.close();
    app = await startApp(held.db, noFetch, { now: () => AT, store: { ...real, assigned } });
    expect(await callText([{ tool: 'notion.search', arguments: { query: 'x' } }])).toBe('[1] notion.search\nnot_found: That connector is no longer shared with you.');
    expect(reads).toBeGreaterThan(1);
  });

  test('nothing a person reads names an owner: the instructions, the tool list, the Asks and the reworded refusals speak to them', async () => {
    await addConnector(held.db, NOTION, 'Notion', headerSecret(), { policy: JSON.stringify({ write: 'ask', tools: { delete_page: 'deny' } }) });
    await grant(held.db, { connector: NOTION }, toEveryone, '{}');
    await grant(held.db, { store: CLIENTS }, toMember(PLAIN), JSON.stringify({ read: 'deny' }));
    const init = (await (await rpc(app, plain, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json()) as { result: { instructions: string } };
    const list = await (await rpc(app, plain, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).text();
    const blocked = await callText([{ tool: 'notion.delete_page', arguments: {} }]);
    const asked = await callText([{ tool: 'notion.update_page', arguments: { page_id: 'p1' } }]);
    expect(await denyOwnAsk(approvalIn(asked))).toBe(true);
    const denied = await callText([{ tool: 'notion.update_page', arguments: { page_id: 'p1' }, approval: approvalIn(asked) }]);
    const noteAsked = text(await memory(app, plain, { command: 'create', path: '/memories/collections/notes/a.md', file_text: 'a' }));
    expect(await denyOwnAsk(approvalIn(noteAsked))).toBe(true);
    const noteDenied = await refused(app, plain, { command: 'create', path: '/memories/collections/notes/a.md', file_text: 'a', approval: approvalIn(noteAsked) });
    const noteBlocked = await refused(app, plain, { command: 'view', path: '/memories/collections/clients/MEMORY.md' });
    await fillWaiting();
    const tooMany = await callText([{ tool: 'notion.update_page', arguments: { page_id: 'p2' } }]);
    const noteTooMany = await refused(app, plain, { command: 'create', path: '/memories/collections/notes/b.md', file_text: 'b' });
    const waiting = '50 approval requests are already waiting for you or an admin of your organization. Wait for answers before asking again.';
    expect(list).toContain('Tools your organization blocked are never returned.');
    expect(list).toContain('- denied or blocked: you or an admin of your organization refused this call, or your organization blocked it.');
    expect(list).toContain('- signin: the connector must be signed in again. An admin of your organization does it on the Connectors page on metro.box.');
    expect(list).toContain('The 5-letter approval id, only when repeating a call you or an admin of your organization approved.');
    expect(blocked).toBe("[1] notion.delete_page\nblocked: Blocked by your organization's policy for notion (delete_page).");
    expect(denied).toBe(`[1] notion.update_page\ndenied: You or an admin of your organization denied this call (approval ${approvalIn(asked)}). Do not repeat it.`);
    expect(noteDenied).toBe(`denied: You or an admin of your organization denied this call (approval ${approvalIn(noteAsked)}). Do not repeat it.`);
    expect(noteBlocked).toBe("Error: blocked by your organization's policy: you may not read in the collection Clients (/memories/collections/clients).");
    expect(tooMany).toBe(`[1] notion.update_page\nunavailable: ${waiting}`);
    expect(noteTooMany).toBe(waiting);
    for (const said of [init.result.instructions, list, blocked, asked, denied, noteAsked, noteDenied, noteBlocked, tooMany, noteTooMany]) expect(said).not.toMatch(/owner/i);
  }, 20_000);
});
