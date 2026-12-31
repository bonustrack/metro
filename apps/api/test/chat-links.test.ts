import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { chatLink } from '@metro-labs/core/chat-links';
import { textDigest, verifyChatTicket } from '@metro-labs/http/chat-ticket';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleSharedChatsRequest } from '../src/chats/shared.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const AGENT = 'agent000001';
const CLOSED = 'a chat you cannot open';

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let ours: SignedAgent;
const now = Date.parse('2026-12-16T09:00:00.000Z');
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };
const ticketKeys = { keyFor: (kid: string) => Promise.resolve(kid === 'chat-key' ? pair.publicKey : null) };
const seal = randomBytes(32);

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

interface Row {
  id: string;
  role: string;
  text: string;
  answeredBy: string | null;
  aside?: boolean;
  mentions?: { id: string; name: string }[];
  reply: { parts: { text: string }[] } | null;
}

async function api(method: string, path: string, body?: unknown, who = ALICE): Promise<Answer> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const messageOf = (answer: Answer): Row => answer.body.message as Row;

async function start(text = 'Hello there', members: string[] = [BOB]): Promise<{ chat: string; message: string }> {
  const res = await api('POST', '/api/chats', { agent: AGENT, text, members });
  expect(res.status).toBe(200);
  return { chat: (res.body.chat as { id: string }).id, message: messageOf(res).id };
}

const write = (chat: string, text: string, who = ALICE): Promise<Answer> => api('POST', `/api/chats/${chat}/messages`, { text }, who);

const rows = async (chat: string): Promise<Row[]> => (await api('GET', `/api/chats/${chat}`)).body.messages as Row[];

const reply = (chat: string, message: string, text: string): Promise<Response> => agentCall({ base, host } as never, ours, '/api/agents/chats/reply', { chat, message, reply: { parts: [{ type: 'text', text }], state: 'done', error: null } }, now);

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleSharedChatsRequest(req, res, chats) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'owner', 'now', 'now')`);
  for (const [user, name] of [[ALICE, 'Alice'], [BOB, 'Bob'], [CAROL, 'Carol Stone']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${user.slice(-3).toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  await held.db.execute(sql`UPDATE agents SET name = 'Emma' WHERE id = ${AGENT}`);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

const linkTo = (chat: string, title: string): string => chatLink(`#/stage/chat/${chat}`, title);

const texts = async (chat: string, who = ALICE): Promise<(string | undefined)[]> => ((await api('GET', `/api/chats/${chat}`, undefined, who)).body.messages as Row[]).map((row) => row.text ?? row.reply?.parts[0]?.text);

const shared = async (chat: string, who?: string): Promise<string[]> => {
  const token = who === undefined ? undefined : await bearer({ sub: who, org_id: 'org_01ELSEWHERE0000', role: 'member' });
  return (((await (await request(`${base}/api/shared/chats/${chat}`, 'GET', token)).json()) as { messages: Row[] }).messages).map((row) => row.text ?? row.reply?.parts[0]?.text ?? '');
};

describe('earlier messages of one chat', () => {
  test('checks the reader and linked titles again, and reads strictly before the cursor without issuing tickets', async () => {
    const { chat: named } = await start('Secret plan', []);
    const { chat, message } = await start(`ask ${linkTo(named, 'Secret plan')} now`);
    await reply(chat, message, 'Only in this chat');
    await write(chat, 'Newer');
    const path = `/api/chats/${chat}/messages?before=3`;
    const earlier = await api('GET', path, undefined, BOB);
    expect(earlier.status).toBe(200);
    expect(earlier.body.chat).toBe(chat);
    expect((earlier.body.messages as Row[]).map((row) => row.text ?? row.reply?.parts[0]?.text)).toEqual([`ask ${CLOSED} now`, 'Only in this chat']);
    expect(earlier.body.ticket).toBeUndefined();
    expect((await api('GET', path, undefined, CAROL)).status).toBe(404);
    await api('PATCH', `/api/chats/${chat}`, { members: [] });
    expect((await api('GET', path, undefined, BOB)).status).toBe(404);
    expect((await api('GET', `/api/chats/${chat}/messages?before=1`)).body.messages).toEqual([]);
    for (const cursor of ['', '-1', '0', '1.2', '99999999999']) expect((await api('GET', `/api/chats/${chat}/messages?before=${cursor}`)).status).toBe(400);
  });

  test('a message link opens for who may open the chat only, and the message of another chat is in no read', async () => {
    const { chat: hidden, message: secret } = await start('Secret plan', []);
    const { chat, message: first } = await start('Hello there');
    await write(chat, 'Newer');
    const guest = 'user_01GUEST';
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${guest}, 'Gus', 'gus@example.com', 'now')`);
    await held.db.execute(sql`INSERT INTO chat_members (chat, user_id, added_by, added_at, guest) VALUES (${chat}, ${guest}, ${ALICE}, ${now}, true)`);
    const reads = (id: string): string[] => [`/api/chats/${id}`, `/api/chats/${id}/messages?before=2`];
    for (const who of [ALICE, BOB])
      for (const path of reads(chat)) {
        const page = await api('GET', path, undefined, who);
        expect(page.status).toBe(200);
        const ids = (page.body.messages as Row[]).map((row) => row.id);
        expect(ids).toContain(first);
        expect(ids).not.toContain(secret);
      }
    const closed = [...reads(chat).flatMap((path) => [[path, CAROL], [path, guest]]), ...reads(hidden).flatMap((path) => [[path, BOB], [path, CAROL], [path, guest]])];
    for (const [path = '', who] of closed) {
      const page = await api('GET', path, undefined, who);
      expect([path, who, page.status, page.body]).toEqual([path, who, 404, { error: 'no such chat' }]);
    }
    expect(await shared(chat, guest)).toEqual(['Hello there', 'Newer']);
    const elsewhere = await bearer({ sub: guest, org_id: 'org_01ELSEWHERE0000', role: 'member' });
    expect((await request(`${base}/api/shared/chats/${hidden}`, 'GET', elsewhere)).status).toBe(404);
    for (const path of reads(chat)) expect((await request(`${base}${path}`, 'GET')).status).toBe(401);
  });
});

describe('a chat named with # in another chat', () => {
  test('shows the title it has now, in a message and in a reply', async () => {
    const { chat: named } = await start('Landing page', []);
    const { chat, message } = await start(`ask ${linkTo(named, 'Landing page')} now`, []);
    expect((await reply(chat, message, `I read ${linkTo(named, 'Landing page')}.`)).status).toBe(200);
    expect((await api('PATCH', `/api/chats/${named}`, { title: 'Home [v2]' })).status).toBe(200);
    expect(await texts(chat)).toEqual([`ask ${linkTo(named, 'Home v2')} now`, `I read ${linkTo(named, 'Home v2')}.`]);
  });

  test('never tells its title to a member who cannot open it, a guest or a public reader, nor when it is gone', async () => {
    const { chat: named } = await start('Secret plan', []);
    const { chat, message } = await start(`ask ${linkTo(named, 'Secret plan')} now`);
    await reply(chat, message, `Asked ${linkTo(named, 'Secret plan')}`);
    const hidden = [`ask ${CLOSED} now`, `Asked ${CLOSED}`];
    expect(await texts(chat, BOB)).toEqual(hidden);
    const guest = 'user_01GUEST';
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${guest}, 'Gus', 'gus@example.com', 'now')`);
    for (const one of [chat, named]) await held.db.execute(sql`INSERT INTO chat_members (chat, user_id, added_by, added_at, guest) VALUES (${one}, ${guest}, ${ALICE}, ${now}, true)`);
    await held.db.execute(sql`UPDATE chats SET public = true`);
    expect(await shared(chat, guest)).toEqual(hidden);
    expect(await shared(chat)).toEqual(hidden);
    expect((await texts(chat))[0]).toContain('Secret plan');
    await api('PATCH', `/api/chats/${named}`, { members: [BOB] });
    expect((await texts(chat, BOB))[0]).toContain('Secret plan');
    await api('DELETE', `/api/chats/${named}`);
    expect(await texts(chat)).toEqual(hidden);
  });

  test('is not in the title of a chat it starts, and shows as its title in the list preview', async () => {
    const { chat: named } = await start('Secret plan', []);
    const { chat } = await start(`Ask ${linkTo(named, 'Secret plan')} if it is final`);
    const listed = async (who: string) => ((await api('GET', '/api/chats?preview=1', undefined, who)).body.chats as { id: string; title: string; lastMessage: { text: string } }[]).find((one) => one.id === chat);
    expect((await listed(ALICE))?.title).toBe('Ask another chat if it is final');
    expect((await listed(ALICE))?.lastMessage.text).toBe('Ask #Secret plan if it is final');
    expect((await listed(BOB))?.lastMessage.text).toBe('Ask another chat if it is final');
  });

  test('a person named in its title is not mentioned, and it does not make an aside', async () => {
    const { chat: named } = await start('ask @Bob', []);
    const { chat } = await start();
    expect(messageOf(await write(chat, `${linkTo(named, 'ask @Bob')} is it done?`))).toMatchObject({ mentions: [], answeredBy: null });
    const sent = messageOf(await write(chat, `${linkTo(named, 'x')} @Bob look`));
    expect([sent.aside, sent.mentions?.map((one) => one.id)]).toEqual([undefined, [BOB]]);
  });

  test('Try again answers the text its ticket is signed for, whatever the title is now', async () => {
    const { chat: named } = await start('Before', []);
    const text = `ask ${linkTo(named, 'Before')}`;
    const { chat, message } = await start(text);
    await api('PATCH', `/api/chats/${named}`, { title: 'After' });
    const again = await api('POST', `/api/chats/${chat}/messages/${message}/ticket`);
    expect(again.body.text).toBe(text);
    expect((await verifyChatTicket(again.body.ticket, ticketKeys, now))?.digest).toBe(textDigest(text));
  });
});
