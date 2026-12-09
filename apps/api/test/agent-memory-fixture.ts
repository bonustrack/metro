import { generateKeyPairSync, randomBytes, randomInt, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import { agentKeyId, rawPublicKey, signAgentRequest } from '@metro-labs/http/agent-signature';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleAgentMemoryRequest, type AgentMemoryDeps } from '../src/memory/agent-api.ts';
import { handleMemoryApiRequest } from '../src/memory/api.ts';
import type { MemoryLimits } from '@metro-labs/connectors/memory-model';
import { bearer, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { ownCollections, shareWithEveryone } from './everyone-fixture.ts';
import { addAgent, testDb, type TestDb } from './pglite-db.ts';

export const ADMIN = 'user_01MEMADMIN';
export const MEMBER = 'user_01MEMMEMBER';
export const AGENT = 'agent000001';
export const OTHER_AGENT = 'agent000002';
export const STRANGER_AGENT = 'agent000003';

const ROLES: Record<string, 'admin' | 'member'> = { [ADMIN]: 'admin', [MEMBER]: 'member' };

export interface Answer {
  status: number;
  body: Record<string, unknown>;
}

export interface Key {
  id: string;
  signing: KeyObject;
}

export interface MemoryTest {
  held: TestDb;
  deps: AgentMemoryDeps & { limits: Partial<MemoryLimits> };
  clock: { now: number };
  seal: Buffer;
  call: (method: string, path: string, body?: unknown, who?: string, org?: string) => Promise<Answer>;
  signed: (name: string, body: unknown, key?: Key) => Promise<Answer>;
  enroll: (agent: string, owner?: string) => Promise<Key>;
  key: () => Key;
  shared: { all: boolean };
  base: () => string;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

const parsed = async (res: Response): Promise<Answer> => {
  const text = await res.text();
  return { status: res.status, body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>) };
};

export async function startMemory(): Promise<MemoryTest> {
  const held = await testDb();
  const clock = { now: Date.parse('2026-12-02T09:00:00.000Z') };
  const seal = randomBytes(32);
  const deps: MemoryTest['deps'] = {
    keys: await testKeys(),
    db: () => held.db,
    seal: () => seal,
    now: () => clock.now,
    limits: {},
    identities: agentKeyStore(() => held.db),
    nonces: agentNonceStore(() => held.db, () => clock.now),
    auth: new AgentAuth('', () => clock.now),
  };
  const server = createServer((req, res) => {
    if (!handleAgentMemoryRequest(req, res, deps) && !handleMemoryApiRequest(req, res, deps)) res.writeHead(404).end();
  });
  const host = await listen(server);
  deps.auth = new AgentAuth(host, () => clock.now);
  let ours: Key | null = null;
  const enroll = async (agent: string, owner = TEST_OWNER): Promise<Key> => {
    const pair = generateKeyPairSync('ed25519');
    const signingKey = rawPublicKey(pair.publicKey);
    const id = agentKeyId(signingKey);
    await agentKeyStore(() => held.db).enroll({ agent, owner, keyId: id, signingKey, enrolledBy: 'user_01TEST', enrolledAt: new Date().toISOString() });
    return { id, signing: pair.privateKey };
  };
  const key = (): Key => {
    if (ours === null) throw new Error('reset first');
    return ours;
  };
  const shared = { all: true };
  const call: MemoryTest['call'] = async (method, path, body, who = ADMIN, org = TEST_OWNER) => {
    if (shared.all && (ROLES[who] ?? 'member') === 'member') {
      await ownCollections(held.db, org, clock.now);
      await shareWithEveryone(held.db, org);
    }
    const headers: Record<string, string> = { authorization: await bearer({ sub: who, org_id: org, role: ROLES[who] ?? 'member' }) };
    if (body !== undefined) headers['content-type'] = 'application/json';
    return parsed(await fetch(`http://${host}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  };
  const signed: MemoryTest['signed'] = async (name, body, signer = key()) => {
    const path = `/api/agents/memory/${name}`;
    const text = JSON.stringify(body);
    const authorization = signAgentRequest({ method: 'POST', host, path, body: Buffer.from(text) }, signer.signing, signer.id, clock.now);
    return parsed(await fetch(`http://${host}${path}`, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: text }));
  };
  const reset = async (): Promise<void> => {
    await held.reset();
    shared.all = true;
    for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
    await addAgent(held.db, AGENT, TEST_OWNER);
    await addAgent(held.db, OTHER_AGENT, TEST_OWNER);
    await addAgent(held.db, STRANGER_AGENT, TEST_STRANGER);
    deps.limits = {};
    deps.seal = () => seal;
    clock.now = Date.parse('2026-12-02T09:00:00.000Z');
    ours = await enroll(AGENT);
  };
  return {
    held,
    deps,
    clock,
    seal,
    call,
    shared,
    base: () => `http://${host}`,
    signed,
    enroll,
    key,
    reset,
    close: async () => {
      server.close();
      await held.close();
    },
  };
}

export const field = <T>(value: unknown, key: string): T => (value as Record<string, T>)[key] as T;

export interface NoteRow {
  id: string;
  path: string;
  size: number;
  revision: number;
  updatedAt: number;
  updatedBy: string | null;
  updatedKind: string;
  deleted: boolean;
}

export const memoryBase = (agent = AGENT): string => `/api/agents/${agent}/memory`;
