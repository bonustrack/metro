import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { verifyChatTicket, type ChatTicket } from '@metro-labs/http/chat-ticket';
import type { KeySource } from '@metro-labs/http/user-token';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { AgentDispatch } from '../src/chats/dispatch.ts';
import { handleSharedChatsRequest } from '../src/chats/shared.ts';
import { accountId } from '../src/db/account-ids.ts';
import { handleAgentSessionsRequest } from '../src/sessions/agent-api.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { testDb, type TestDb } from './pglite-db.ts';

export const ALICE = 'user_01ALICE';
export const BOB = 'user_01BOB';
export const CAROL = 'user_01CAROL';
export const EMMA = 'agent000001';
export const NOVA = 'agent000002';
export const THEO = 'agent000003';
const PEOPLE = { [ALICE]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' };
const AGENTS = { [EMMA]: 'Emma', [NOVA]: 'Nova', [THEO]: 'Theo' };

export interface Answer {
  status: number;
  body: Record<string, unknown>;
}

export interface Row {
  id: string;
  seq: number;
  role: string;
  author: string | null;
  replyTo: string | null;
  answeredBy: string | null;
  text: string | null;
  at?: number;
  agent?: string | null;
  reply?: { parts: { type: string; text?: string }[]; state: string; error: string | null } | null;
  event?: Record<string, unknown> | null;
}

export const words = (text: string, state = 'done') => ({ parts: text === '' ? [] : [{ type: 'text', text }], state, error: null });

export interface BoxCall {
  agent: string;
  path: string;
  run: string;
  text: string;
  context: { name: string; text: string; kind?: string; to?: string }[];
  user: string;
  ticket: ChatTicket | null;
  token: Record<string, unknown>;
  body: Record<string, unknown>;
}

export interface FakeBoxes {
  calls: BoxCall[];
  status: (call: BoxCall) => number;
}

export interface World {
  agents: Record<string, string>;
  serve?: (call: BoxCall, init: RequestInit) => Promise<Response>;
}

export interface Channels {
  held: TestDb;
  base: string;
  ticketKeys: KeySource;
  signing: (agent: string) => SignedAgent;
  enroll: (agent: string, owner: string) => Promise<void>;
  boxes: FakeBoxes;
  dispatch: AgentDispatch;
  runs: (count: number) => Promise<BoxCall[]>;
  quiet: () => Promise<void>;
  clock: { now: number };
  api: (method: string, path: string, body?: unknown, who?: string, role?: 'admin' | 'member') => Promise<Answer>;
  signed: (agent: string, path: string, body: unknown) => Promise<Answer>;
  ticket: (raw: unknown) => Promise<ChatTicket | null>;
  start: (text?: string, extra?: Record<string, unknown>) => Promise<{ chat: string; message: string; answer: Answer }>;
  write: (chat: string, text: string, who?: string, extra?: Record<string, unknown>) => Promise<Answer>;
  rows: (chat: string, who?: string) => Promise<Row[]>;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

const START = Date.parse('2027-01-04T09:00:00.000Z');

export async function channels(world: World = { agents: AGENTS }): Promise<Channels> {
  const held = await testDb();
  const keys = await testKeys();
  const clock = { now: START };
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signer = { kid: 'chat-key', privateKey: pair.privateKey };
  const seal = randomBytes(32);
  const now = (): number => clock.now;
  const agents = new Map<string, SignedAgent>();
  const ticketKeys: KeySource = { keyFor: (kid) => Promise.resolve(kid === 'chat-key' ? pair.publicKey : null) };
  const ticket: Channels['ticket'] = (raw) => verifyChatTicket(raw, ticketKeys, clock.now);
  const boxes: FakeBoxes = { calls: [], status: () => 200 };
  const plain: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now };
  const dispatch = new AgentDispatch({
    ...plain,
    mint: (claims) => `head.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`,
    localFetch: null,
    fetch: async (url, init) => {
      const { hostname, pathname } = new URL(url);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const read = await ticket(body.ticket);
      const token = JSON.parse(Buffer.from((new Headers(init?.headers).get('authorization') ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
      const call: BoxCall = { agent: hostname.split('.')[0] ?? '', path: pathname, run: read?.message ?? '', text: String(body.text ?? ''), context: JSON.parse(typeof body.context === 'string' ? body.context : '[]') as BoxCall['context'], user: read?.user ?? '', ticket: read, token, body };
      boxes.calls.push(call);
      if (world.serve !== undefined && init !== undefined) return world.serve(call, init);
      return new Response('{}', { status: boxes.status(call) });
    },
  });
  const chatsDeps: ChatsApiDeps = { ...plain, agents: dispatch };
  const until = async (met: () => Promise<boolean>, what: string): Promise<void> => {
    for (let tries = 0; tries < 400; tries += 1) {
      if (await met()) return;
      await Bun.sleep(5);
    }
    throw new Error(`waited too long for ${what}`);
  };
  const quiet = async (): Promise<void> => {
    await until(async () => {
      const { rows: due } = await held.db.execute(sql`SELECT 1 FROM chat_agents AS one WHERE (wake_at <= ${clock.now} AND (SELECT count(*) FROM chat_agents AS live WHERE live.chat = one.chat AND live.run IS NOT NULL AND live.wake_at > ${clock.now}) < 10) OR (run IS NOT NULL AND run_seq IS NULL)`);
      return due.length === 0;
    }, 'the runs to be handed out');
    await Bun.sleep(15);
  };
  const agentDeps: AgentChatsDeps = { ...chatsDeps, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, now), auth: new AgentAuth('', now) };
  const { server, host, base }: { server: Server; host: string; base: string } = await serve((req, res) => handleAgentChatsRequest(req, res, agentDeps) || handleAgentSessionsRequest(req, res, agentDeps) || handleSharedChatsRequest(req, res, chatsDeps) || handleChatsApiRequest(req, res, chatsDeps));
  agentDeps.auth = new AgentAuth(host, now);

  const api: Channels['api'] = async (method, path, body, who = ALICE, role = 'member') => {
    const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role }), body);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const signing = (agent: string): SignedAgent => {
    const signedBy = agents.get(agent);
    if (signedBy === undefined) throw new Error(`no such agent in the fixture: ${agent}`);
    return signedBy;
  };

  return {
    held,
    base,
    ticketKeys,
    signing,
    enroll: async (agent, owner) => {
      agents.set(agent, await enrolled(held.db, agent, owner, false));
    },
    boxes,
    dispatch,
    quiet,
    runs: async (count) => {
      await until(() => Promise.resolve(boxes.calls.length >= count), `${String(count)} calls to an agent's server`);
      await quiet();
      return boxes.calls;
    },
    clock,
    api,
    signed: async (agent, path, body) => {
      const res = await agentCall({ base, host } as never, signing(agent), path, body, clock.now);
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    },
    ticket,
    start: async (text = 'Hello there', extra = {}) => {
      const answer = await api('POST', '/api/chats', { agent: EMMA, text, ...extra });
      return { chat: (answer.body.chat as { id: string }).id, message: (answer.body.message as { id: string }).id, answer };
    },
    write: (chat, text, who = ALICE, extra = {}) => api('POST', `/api/chats/${chat}/messages`, { text, ...extra }, who),
    rows: async (chat, who = ALICE) => (await api('GET', `/api/chats/${chat}?events=1`, undefined, who)).body.messages as Row[],
    reset: async () => {
      clock.now = START;
      await quiet();
      boxes.calls.length = 0;
      boxes.status = () => 200;
      agents.clear();
      await held.reset();
      await held.client.exec('TRUNCATE chats CASCADE');
      await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'owner', 'now', 'now')`);
      for (const [user, name] of Object.entries(PEOPLE)) {
        await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${name.toLowerCase()}@example.com`}, 'now')`);
        await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
      }
      for (const [agent, name] of Object.entries(world.agents)) {
        agents.set(agent, await enrolled(held.db, agent, TEST_OWNER));
        await held.db.execute(sql`UPDATE agents SET name = ${name}, host = ${`${agent}.box.test`} WHERE id = ${agent}`);
      }
      await openAgents(held.db);
    },
    close: async () => {
      server.close();
      await held.close();
    },
  };
}
