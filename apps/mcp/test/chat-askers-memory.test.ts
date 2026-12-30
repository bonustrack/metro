import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { MCP_PATHS, mcpApprovalsOf } from '@metro-labs/http/mcp-server-protocol';
import { eq } from 'drizzle-orm';
import { memoryStoreAgents } from '@metro-labs/connectors/db/memory-schema';
import { pushOutbox } from '@metro-labs/connectors/db/schema';
import { enrollAgent, PGLITE_START_MS, signed, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { BOSS, grant, PLAIN, SALES, seedPeople, toEveryone, toSales } from './member-fixture.ts';
import { AT, memory, ok, setUpMemory, text } from './memory-fixture.ts';
import { addStore, CLIENTS, give, HANDBOOK } from './memory-collections-fixture.ts';
import { addSkill, callSkill, manifest, textOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const SHARED = 'skill000001';
const SECRET = 'skill000002';
const GONE = 'user_01NOLONGERHERE';

let held: TestDb;
let app: TestApp;
let box: TestAgent;

const chatMeta = (users: string[]): Record<string, unknown> => ({ 'box.metro/chat': { users } });
const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));
const skillText = async (name: string, meta?: Record<string, unknown>): Promise<string> => textOf(await callSkill(app, box.token, 'skill', { name }, meta));

async function relayedAudiences(): Promise<Record<string, unknown>> {
  const request = signed(box, MCP_PATHS.approvals, {}, AT);
  const approvals = mcpApprovalsOf(await (await fetch(`${app.base}${MCP_PATHS.approvals}`, { method: 'POST', body: request.body, headers: request.headers })).json());
  return Object.fromEntries(approvals.map((approval) => [approval.id, approval.audience]));
}

const approvalIn = (said: string): string => /\(approval ([a-km-z]{5})\)/.exec(said)?.[1] ?? '';

async function queued(id: string): Promise<void> {
  for (let i = 0; i < 200 && (await held.db.select().from(pushOutbox).where(eq(pushOutbox.approval, id))).length === 0; i += 1) await Bun.sleep(10);
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await seedPeople(held.db);
  box = await enrollAgent(held.db, BOX);
  await grant(held.db, { agent: BOX }, toEveryone);
  await setUpMemory(held.db, BOX);
  await addSkill(held.db, { id: SHARED, name: 'shared', files: [{ path: 'SKILL.md', bytes: manifest('shared') }], agents: [BOX] });
  await addSkill(held.db, { id: SECRET, name: 'secret', files: [{ path: 'SKILL.md', bytes: manifest('secret') }, { path: 'notes.txt', bytes: Buffer.from('hush\n') }], agents: [BOX] });
  await grant(held.db, { skill: SHARED }, toEveryone);
  await grant(held.db, { skill: SECRET }, toSales);
  await addStore(held.db, HANDBOOK, 'handbook', 'Team handbook');
  await addStore(held.db, CLIENTS, 'clients', 'Clients');
  await give(held.db, HANDBOOK, BOX);
  await give(held.db, CLIENTS, BOX);
  await grant(held.db, { store: HANDBOOK }, toEveryone, JSON.stringify({ write: 'ask' }));
  await grant(held.db, { store: CLIENTS }, toSales, '{}');
  app = await startApp(held.db, noFetch, { now: () => AT, approvalHoldMs: 200, tickMs: 20 });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('skills in a chat', () => {
  test('a skill the askers are not all allowed is not available, the same as one that does not exist; the agent session keeps every skill', async () => {
    expect(await skillText('shared', chatMeta([PLAIN]))).toContain('Skill shared, revision 1');
    const hidden = await skillText('secret', chatMeta([PLAIN]));
    expect(hidden).toBe('No skill named secret is available to this agent in this chat. The skills it may use here: shared.');
    expect(await skillText('nothing', chatMeta([PLAIN]))).toBe('No skill named nothing is available to this agent in this chat. The skills it may use here: shared.');
    expect(textOf(await callSkill(app, box.token, 'skill_file', { name: 'secret', path: 'notes.txt' }, chatMeta([PLAIN])))).toBe(hidden);
    expect(await skillText('secret', chatMeta([SALES]))).toContain('Skill secret, revision 1');
    expect(await skillText('secret', chatMeta([BOSS]))).toContain('Skill secret, revision 1');
    expect(await skillText('secret', chatMeta([SALES, PLAIN]))).toBe(hidden);
    expect(await skillText('secret')).toContain('Skill secret, revision 1');
    expect(await skillText('shared', chatMeta([GONE]))).toBe('No skill named shared is available to this agent in this chat. The people it answers here are not allowed any of its skills.');
  });
});

describe('memory in a chat', () => {
  test("only the collections every asker is allowed are listed and reachable, and the agent's own memory stays readable and writable", async () => {
    await ok(app, box.token, { command: 'create', path: '/memories/collections/clients/acme.md', file_text: 'Acme\n' }, chatMeta([BOSS]));
    const listing = await ok(app, box.token, { command: 'view', path: '/memories/collections' }, chatMeta([PLAIN]));
    expect(listing).toContain('/memories/collections/handbook');
    expect(listing).not.toContain('clients');
    expect(text(await memory(app, box.token, { command: 'view', path: '/memories/collections/clients/acme.md' }, chatMeta([PLAIN])))).toContain('is not a collection of this agent');
    expect(text(await memory(app, box.token, { command: 'search', query: 'Acme' }, chatMeta([PLAIN])))).not.toContain('clients/acme.md');
    expect(text(await memory(app, box.token, { command: 'search', query: 'Acme' }))).toContain('clients/acme.md');
    expect(await ok(app, box.token, { command: 'view', path: '/memories/collections/clients/acme.md' }, chatMeta([SALES]))).toContain('Acme');
    expect(await ok(app, box.token, { command: 'view', path: '/memories/collections' })).toContain('/memories/collections/clients');
    for (const users of [[PLAIN], [GONE]]) {
      const note = `/memories/${users[0] === GONE ? 'gone' : 'plain'}.md`;
      expect(await ok(app, box.token, { command: 'create', path: note, file_text: 'what the agent knows\n' }, chatMeta(users))).toContain('File created successfully');
      expect(await ok(app, box.token, { command: 'view', path: note }, chatMeta(users))).toContain('what the agent knows');
    }
    expect(await ok(app, box.token, { command: 'view', path: '/memories/collections' }, chatMeta([GONE]))).toBe('In this chat this agent may use no collection besides its own: the people it answers here are not allowed any of them.');
  });

  test("a collection's policy is the askers' strictest, then the agent's, and its approval goes to its askers or to the members allowed and the admins", async () => {
    await held.db.update(memoryStoreAgents).set({ policy: JSON.stringify({ write: 'ask' }) }).where(eq(memoryStoreAgents.store, CLIENTS));
    const write = { command: 'create', path: '/memories/collections/handbook/rules.md', file_text: 'Be kind.\n' };
    expect(await ok(app, box.token, write)).toContain('File created successfully');
    const chat = approvalIn(text(await memory(app, box.token, { ...write, path: '/memories/collections/handbook/more.md' }, chatMeta([PLAIN]))));
    expect(await ok(app, box.token, { ...write, path: '/memories/collections/handbook/boss.md' }, chatMeta([BOSS]))).toContain('File created successfully');
    const session = approvalIn(text(await memory(app, box.token, { ...write, path: '/memories/collections/clients/new.md' })));
    expect(chat).not.toBe('');
    expect(session).not.toBe('');
    await queued(chat);
    await queued(session);
    expect(await relayedAudiences()).toEqual({ [chat]: [PLAIN], [session]: [BOSS, SALES] });
  });
});
