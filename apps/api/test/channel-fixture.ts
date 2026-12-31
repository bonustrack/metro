import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { verifyChatTicket, type ChatTicket } from '@metro-labs/http/chat-ticket';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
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
  agent?: string | null;
  reply?: { parts: { type: string; text?: string }[]; state: string; error: string | null } | null;
  event?: Record<string, unknown> | null;
}

export const words = (text: string, state = 'done') => ({ parts: text === '' ? [] : [{ type: 'text', text }], state, error: null });

export interface Channels {
  held: TestDb;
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

export async function channels(): Promise<Channels> {
  const held = await testDb();
  const keys = await testKeys();
  const clock = { now: START };
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signer = { kid: 'chat-key', privateKey: pair.privateKey };
  const seal = randomBytes(32);
  const now = (): number => clock.now;
  const agents = new Map<string, SignedAgent>();
  const chatsDeps: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now };
  const agentDeps: AgentChatsDeps = { ...chatsDeps, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, now), auth: new AgentAuth('', now) };
  const { server, host, base }: { server: Server; host: string; base: string } = await serve((req, res) => handleAgentChatsRequest(req, res, agentDeps) || handleChatsApiRequest(req, res, chatsDeps));
  agentDeps.auth = new AgentAuth(host, now);

  const api: Channels['api'] = async (method, path, body, who = ALICE, role = 'member') => {
    const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role }), body);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  return {
    held,
    clock,
    api,
    signed: async (agent, path, body) => {
      const signedBy = agents.get(agent);
      if (signedBy === undefined) throw new Error(`no such agent in the fixture: ${agent}`);
      const res = await agentCall({ base, host } as never, signedBy, path, body, clock.now);
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    },
    ticket: (raw) => verifyChatTicket(raw, { keyFor: (kid) => Promise.resolve(kid === 'chat-key' ? pair.publicKey : null) }, clock.now),
    start: async (text = 'Hello there', extra = {}) => {
      const answer = await api('POST', '/api/chats', { agent: EMMA, text, ...extra });
      return { chat: (answer.body.chat as { id: string }).id, message: (answer.body.message as { id: string }).id, answer };
    },
    write: (chat, text, who = ALICE, extra = {}) => api('POST', `/api/chats/${chat}/messages`, { text, ...extra }, who),
    rows: async (chat, who = ALICE) => (await api('GET', `/api/chats/${chat}?events=1`, undefined, who)).body.messages as Row[],
    reset: async () => {
      clock.now = START;
      agents.clear();
      await held.reset();
      await held.client.exec('TRUNCATE chats CASCADE');
      await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'owner', 'now', 'now')`);
      for (const [user, name] of Object.entries(PEOPLE)) {
        await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${name.toLowerCase()}@example.com`}, 'now')`);
        await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
      }
      for (const [agent, name] of Object.entries(AGENTS)) {
        agents.set(agent, await enrolled(held.db, agent, TEST_OWNER));
        await held.db.execute(sql`UPDATE agents SET name = ${name} WHERE id = ${agent}`);
      }
      await openAgents(held.db);
    },
    close: async () => {
      server.close();
      await held.close();
    },
  };
}
