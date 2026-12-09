import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expirePrompts, forgetAllPrompts, pendingPrompts, promptAudience } from '../src/approvals/pending.ts';
import { setApprovalAgent } from '../src/approvals/link.ts';
import { newAgentKey, saveAgentKey } from '../src/connectors/agent-key.ts';
import { forgetAnnounced, setAnnouncedFile } from '../src/mcp-server/announced.ts';
import { chatCallAskers, forgetChatCalls, noteChatCall } from '../src/mcp-server/chat-askers.ts';
import { forgetChatMarks, markChatCalls, setChatMarksFile } from '../src/mcp-server/chat-marks.ts';
import type { McpServerLink } from '../src/mcp-server/link.ts';
import { connectorCallAnswered, forgetServerApprovals, holdServerApproval } from '../src/mcp/server-approvals.ts';
import { approvalsMeta, type McpApproval } from '@metro-labs/http/mcp-server-protocol';
import { ALICE_ID, only, rig, startTurn, tick, type Rig } from './chat-rig.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { authAs, TEST_OWNER } from './identity-helper.ts';
import { AGENT, approval, fakeMcpServer, linkTo, type FakeMcpServer } from './mcp-server-fixture.ts';
import { settle, waitFor } from './wait.ts';

const BOB_ID = 'user_01BOB';
const ADMIN_ID = 'user_01CAROLADMIN';
const PAGE_P1 = { page_id: 'p1', title: 'Weekly notes' };
const PAGE_P2 = { page_id: 'p2', title: 'Weekly notes' };
const callOf = (args: Record<string, unknown>) => ({ calls: [{ tool: 'notion.update_page', arguments: args }] });

let page: Daemon | undefined;
let fake: FakeMcpServer;
let link: McpServerLink | undefined;
let dir = '';
let made: Rig | undefined;

async function asPerson(user: string, method: string, path: string, body?: unknown, role: 'admin' | 'member' = 'member'): Promise<{ status: number; body: Record<string, unknown> }> {
  if (page === undefined) throw new Error('no page daemon');
  const res = await fetch(`${page.base}/api/approvals${path}`, {
    method,
    headers: { authorization: await authAs(TEST_OWNER, user, role), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const listedFor = async (user: string, role: 'admin' | 'member' = 'member'): Promise<unknown[]> => {
  const listed = (await asPerson(user, 'GET', '', undefined, role)).body.approvals;
  return Array.isArray(listed) ? listed.map((row: { id?: unknown }) => row.id) : [];
};

async function arrives(id: string, args: Record<string, unknown>): Promise<void> {
  fake.pending.push(approval(id, { origin: 'box', preview: JSON.stringify(args) }));
  await waitFor(() => pendingPrompts().some((p) => p.requestId === id));
}

async function arrivesFor(id: string, args: Record<string, unknown>, audience: unknown): Promise<McpApproval> {
  const row = Object.assign(approval(id, { origin: 'box', preview: JSON.stringify(args) }), { audience });
  fake.pending.push(row);
  await waitFor(() => pendingPrompts().some((p) => p.requestId === id));
  return row;
}

beforeAll(async () => {
  forgetAllPrompts();
  setApprovalAgent(() => ({ owner: TEST_OWNER, agent: 'row00000001' }));
  page = await bootDaemon({});
  fake = await fakeMcpServer();
});

afterAll(async () => {
  await page?.close();
  await fake.close();
  setApprovalAgent(() => ({ owner: null, agent: null }));
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-chat-approvals-'));
  const key = newAgentKey();
  saveAgentKey(key, { server: AGENT, organization: TEST_OWNER, at: new Date().toISOString() }, dir);
  fake.signers.add(key.signingKey);
  fake.pending = [];
  fake.answers = [];
  forgetServerApprovals();
  forgetChatCalls();
  setAnnouncedFile(join(dir, 'mcp-approvals.json'));
  setChatMarksFile(join(dir, 'chat-approvals.json'));
  link = linkTo(fake, dir, holdServerApproval, undefined, TEST_OWNER);
  link.start();
});

afterEach(async () => {
  await link?.stop();
  link = undefined;
  if (made !== undefined) rmSync(made.dir, { recursive: true, force: true });
  made = undefined;
  forgetAllPrompts();
  forgetAnnounced();
  forgetChatMarks();
  rmSync(dir, { recursive: true, force: true });
});

describe('a connector approval asked from a metro.box chat', () => {
  test('is listed and answered only by the person whose message the call works for; other members and admins see no trace of it', async () => {
    markChatCalls(callOf(PAGE_P1), [ALICE_ID]);
    await arrives('abcde', PAGE_P1);
    await arrives('bcdef', PAGE_P2);
    expect(await listedFor(ALICE_ID)).toEqual(expect.arrayContaining(['abcde', 'bcdef']));
    expect(await listedFor(BOB_ID)).toEqual(['bcdef']);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual(['bcdef']);
    const unknown = await asPerson(BOB_ID, 'POST', '/zzzzz', { decision: 'allow' });
    expect(unknown.status).toBe(404);
    expect(await asPerson(BOB_ID, 'POST', '/abcde', { decision: 'allow' })).toEqual(unknown);
    expect(await asPerson(ADMIN_ID, 'POST', '/abcde', { decision: 'deny' }, 'admin')).toEqual(unknown);
    await tick(60);
    expect(fake.answers).toEqual([]);
    expect((await asPerson(ALICE_ID, 'POST', '/abcde', { decision: 'allow' })).status).toBe(200);
    await waitFor(() => fake.answers.length === 1);
    expect(fake.answers).toEqual([{ id: 'abcde', decision: 'allow' }]);
    expect((await asPerson(BOB_ID, 'POST', '/bcdef', { decision: 'deny' })).status).toBe(200);
    await waitFor(() => fake.answers.length === 2);
  });

  test('one Metro cannot tie to a person is shown to nobody, answered by nobody, and denied by the expiry', async () => {
    markChatCalls(callOf(PAGE_P1), []);
    await arrives('cdefg', PAGE_P1);
    for (const [user, role] of [[ALICE_ID, 'member'], [BOB_ID, 'member'], [ADMIN_ID, 'admin']] as const) {
      expect(await listedFor(user, role)).toEqual([]);
      expect((await asPerson(user, 'POST', '/cdefg', { decision: 'allow' }, role)).status).toBe(404);
    }
    expect(await expirePrompts(Date.now() + 25 * 3_600_000)).toBe(1);
    await waitFor(() => fake.answers.length === 1);
    expect(fake.answers).toEqual([{ id: 'cdefg', decision: 'deny' }]);
  });

  test('each chat call joins only the approval its own answer names; the agent session asking the same call makes it everyone\'s', async () => {
    const answer = (ids: string[]) => ({ content: [], _meta: approvalsMeta(ids) });
    const alice = markChatCalls(callOf(PAGE_P1), [ALICE_ID]);
    await arrives('ghkmn', PAGE_P1);
    connectorCallAnswered(answer(['ghkmn']), { marks: alice, users: [ALICE_ID] });
    expect(await listedFor(BOB_ID)).toEqual([]);
    connectorCallAnswered(answer(['ghkmn']), { marks: markChatCalls(callOf(PAGE_P1), [BOB_ID]), users: [BOB_ID] });
    expect(await listedFor(BOB_ID)).toEqual(['ghkmn']);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual([]);
    connectorCallAnswered(answer(['ghkmn']), null);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual(['ghkmn']);
  });

  test('a chat call that needed no approval never captures the session\'s identical call made minutes later', async () => {
    connectorCallAnswered({ content: [], _meta: approvalsMeta([]) }, { marks: markChatCalls(callOf(PAGE_P2), [ALICE_ID]), users: [ALICE_ID] });
    await arrives('hkmnp', PAGE_P2);
    expect(promptAudience('hkmnp')).toBeUndefined();
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual(['hkmnp']);
    expect(await listedFor(BOB_ID)).toEqual(['hkmnp']);
  });

  test('two people writing in one live chat session: each call is tied to the person whose message it works for, and a call naming several people or an unknown message is nobody\'s', async () => {
    made = rig({ asked: noteChatCall });
    startTurn(made, 1);
    made.turns.start({ id: 'msg00000002', chat: 'chat0000001', author: BOB_ID, prompt: 'and mine', from: { name: 'Bob', email: 'bob@example.com' } });
    const child = only(made.children);
    child.say({ t: 'call', id: 'toolu_alice', of: ['msg00000001'] });
    child.say({ t: 'call', id: 'toolu_bob', of: ['msg00000002'] });
    child.say({ t: 'call', id: 'toolu_post', of: ['msg00000001', 'msg00000002'] });
    child.say({ t: 'call', id: 'toolu_stranger', of: ['msg09999999'] });
    child.say({ t: 'call', id: 'toolu_nobody', of: [] });
    await tick();
    expect(await chatCallAskers('toolu_alice', 50)).toEqual([ALICE_ID]);
    expect(await chatCallAskers('toolu_bob', 50)).toEqual([BOB_ID]);
    expect(await chatCallAskers('toolu_post', 50)).toEqual([]);
    expect(await chatCallAskers('toolu_stranger', 50)).toEqual([]);
    expect(await chatCallAskers('toolu_nobody', 50)).toEqual([]);

    markChatCalls(callOf(PAGE_P1), [ALICE_ID]);
    markChatCalls(callOf(PAGE_P2), [BOB_ID]);
    await arrives('defgh', PAGE_P1);
    await arrives('efghk', PAGE_P2);
    expect(await listedFor(ALICE_ID)).toEqual(['defgh']);
    expect(await listedFor(BOB_ID)).toEqual(['efghk']);
    expect((await asPerson(ALICE_ID, 'POST', '/efghk', { decision: 'allow' })).status).toBe(404);
    expect((await asPerson(BOB_ID, 'POST', '/efghk', { decision: 'allow' })).status).toBe(200);
  });
});

describe('an approval whose people mcp.metro.box names', () => {
  test('outside a chat is listed and answered only by them', async () => {
    await arrivesFor('abcde', PAGE_P1, [BOB_ID, ADMIN_ID]);
    expect(await listedFor(ALICE_ID)).toEqual([]);
    expect(await listedFor(BOB_ID)).toEqual(['abcde']);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual(['abcde']);
    expect((await asPerson(ALICE_ID, 'POST', '/abcde', { decision: 'allow' })).status).toBe(404);
    expect((await asPerson(BOB_ID, 'POST', '/abcde', { decision: 'allow' })).status).toBe(200);
    await waitFor(() => fake.answers.length === 1);
    expect(fake.answers).toEqual([{ id: 'abcde', decision: 'allow' }]);
  });

  test('from a chat never reaches more people than the box saw ask, and the agent session asking the same call never opens it', async () => {
    markChatCalls(callOf(PAGE_P1), [ALICE_ID]);
    await arrivesFor('bcdef', PAGE_P1, [ALICE_ID, BOB_ID, ADMIN_ID]);
    markChatCalls(callOf(PAGE_P2), [ALICE_ID]);
    await arrivesFor('cdefg', PAGE_P2, null);
    expect(promptAudience('bcdef')).toEqual([ALICE_ID]);
    expect(promptAudience('cdefg')).toEqual([ALICE_ID]);
    connectorCallAnswered({ content: [], _meta: approvalsMeta(['bcdef', 'cdefg']) }, null);
    expect(await listedFor(BOB_ID)).toEqual([]);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual([]);
    expect(await listedFor(ALICE_ID)).toEqual(expect.arrayContaining(['bcdef', 'cdefg']));
    markChatCalls(callOf({ page_id: 'p4' }), [ALICE_ID]);
    await arrivesFor('defgh', { page_id: 'p4' }, [BOB_ID]);
    expect(await listedFor(ALICE_ID)).not.toContain('defgh');
    expect(await listedFor(BOB_ID)).toEqual([]);
  });

  test('sent again, it can only lose people: a narrower list narrows it, a wider list or null adds nobody, and a chat caller whose own call named it stays', async () => {
    const row = await arrivesFor('efghk', PAGE_P1, [ALICE_ID, BOB_ID]);
    Object.assign(row, { audience: [ALICE_ID, ADMIN_ID] });
    await waitFor(() => promptAudience('efghk')?.length === 1);
    expect(promptAudience('efghk')).toEqual([ALICE_ID]);
    Object.assign(row, { audience: null });
    await settle(120);
    expect(await listedFor(ADMIN_ID, 'admin')).toEqual([]);
    expect(await listedFor(ALICE_ID)).toEqual(['efghk']);
    const chat = await arrivesFor('fghkm', PAGE_P2, [ALICE_ID]);
    connectorCallAnswered({ content: [], _meta: approvalsMeta(['fghkm']) }, { marks: markChatCalls(callOf(PAGE_P2), [BOB_ID]), users: [BOB_ID] });
    expect(await listedFor(BOB_ID)).toEqual(['fghkm']);
    Object.assign(chat, { audience: [] });
    await waitFor(() => promptAudience('fghkm')?.length === 1);
    expect(promptAudience('fghkm')).toEqual([BOB_ID]);
  });

  test('a list Metro cannot read is shown to nobody, and an approval without one keeps the box rule', async () => {
    await arrivesFor('ghkmn', PAGE_P1, ['not a user id']);
    await arrivesFor('hkmnp', PAGE_P2, 'everyone');
    await arrives('kmnpq', { page_id: 'p3' });
    for (const [user, role] of [[ALICE_ID, 'member'], [ADMIN_ID, 'admin']] as const) expect(await listedFor(user, role)).toEqual(['kmnpq']);
  });
});
