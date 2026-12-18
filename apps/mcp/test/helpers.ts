import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { agentKeyId, rawPublicKey, signAgentRequest } from '@metro-labs/http/agent-signature';
import { agentKeyStore, type AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { Database } from '@metro-labs/connectors/db/database';
import type { ConnectorRow } from '@metro-labs/connectors/db/connectors';
import { sealConnectorSecret, type ConnectorSecret } from '@metro-labs/connectors/model';
import * as schema from '@metro-labs/connectors/db/schema';
import { handleRequest, mcpDeps } from '../src/app.ts';
import type { McpDeps } from '../src/deps.ts';
import { tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import { listen, newToken, OWNER } from './db-fixture.ts';

export { listen, newToken, OWNER, PGLITE_START_MS, testDb, type TestDb } from './db-fixture.ts';
export const STRANGER = 'org_01TESTSTRANGER00';
export const HOST = 'mcp.metro.box';
export const APP_URL = 'https://metro.box';
export const MASTER = randomBytes(32);
export const VENDOR_ORIGIN = 'https://vendor.example.com';

export interface TestAgent {
  signing: KeyObject;
  row: AgentKeyRow;
  token: string;
}

export async function enrollAgent(db: Database, agent: string, owner = OWNER): Promise<TestAgent> {
  const signing = generateKeyPairSync('ed25519');
  const signingKey = rawPublicKey(signing.publicKey);
  const row: AgentKeyRow = { agent, owner, keyId: agentKeyId(signingKey), signingKey, enrolledBy: 'user_01TEST', enrolledAt: new Date().toISOString() };
  await db.insert(schema.agents).values({ id: agent, owner, host: `${agent.toLowerCase()}.tail0000.ts.net`, addedAt: '2026-10-14T00:00:00.000Z', slug: agent.toLowerCase() });
  await agentKeyStore(() => db).enroll(row);
  const token = newToken();
  await db.update(schema.agentKeys).set({ mcpTokenHash: tokenHashOf(token) }).where(eq(schema.agentKeys.agent, agent));
  return { signing: signing.privateKey, row, token };
}

export async function addConnector(db: Database, id: string, name: string, secret: ConnectorSecret, patch: Partial<ConnectorRow> = {}): Promise<ConnectorRow> {
  const at = new Date().toISOString();
  const row: ConnectorRow = { id, owner: OWNER, name, url: VENDOR_ORIGIN, auth: secret.kind, authGeneration: 'generation1', policy: null, secret: null, detail: null, createdBy: 'user_01TEST', createdAt: at, updatedAt: at, ...patch };
  row.secret = sealConnectorSecret(MASTER, row, secret);
  await db.insert(schema.connectors).values(row);
  return row;
}

export async function assign(db: Database, connector: string, agent: string, policy: string | null = null): Promise<void> {
  await db.insert(schema.connectorAgents).values({ connector, agent, policy, createdBy: 'user_01TEST', createdAt: new Date().toISOString() });
}

export const headerSecret = (path = '/mcp', value = 'Bearer VENDOR_KEY'): ConnectorSecret => ({ kind: 'header', targetUrl: `${VENDOR_ORIGIN}${path}`, name: 'Authorization', value });

export function signed(agent: TestAgent, path: string, input: unknown, now = Date.now()): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify(input);
  return { body, headers: { 'content-type': 'application/json', authorization: signAgentRequest({ method: 'POST', host: HOST, path, body: Buffer.from(body) }, agent.signing, agent.row.keyId, now) } };
}

export function rewrite(base: string): FetchLike {
  return (input, init) => fetch(String(input).replace(VENDOR_ORIGIN, base), init);
}

export interface TestApp {
  deps: McpDeps;
  base: string;
  close: () => Promise<void>;
}

export async function startApp(db: Database, fetchImpl: FetchLike, settings: Partial<McpDeps> & { tickMs?: number } = {}): Promise<TestApp> {
  const { tickMs, ...overrides } = settings;
  const deps = { ...mcpDeps({ key: MASTER, db: () => db, publicHost: HOST, appUrl: APP_URL, fetch: fetchImpl, callFetch: fetchImpl, ...(overrides.now === undefined ? {} : { now: overrides.now }), ...(tickMs === undefined ? {} : { tickMs }) }), ...overrides };
  const started = await listen((req, res) => {
    handleRequest(req, res, deps);
  });
  return { deps, base: started.base, close: started.close };
}

export async function rpc(app: TestApp, token: string | null, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${app.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...headers }, body: JSON.stringify(body) });
}

export interface CallAnswer {
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export async function callTool(app: TestApp, token: string, name: string, args: unknown): Promise<CallAnswer> {
  const res = await rpc(app, token, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } });
  const body = await res.json() as { result: CallAnswer };
  return body.result;
}

export const texts = (result: { content: { type: string; text?: string }[] }): string[] => result.content.map((block) => block.text ?? '');
