import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { agentKeyId, rawPublicKey } from '@metro-labs/http/agent-signature';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { askersMayUseGateway } from '@metro-labs/connectors/db/asker-access';
import { createAgentToken, tokenHashOf, type TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import * as schema from '@metro-labs/connectors/db/schema';
import { sealModelSecret, type ModelSecret } from '@metro-labs/connectors/model-secret';
import { routeText, type ModelRoute } from '@metro-labs/connectors/model-route';
import { handleRequest, type GatewayAppDeps, type Upstreams } from '../src/app.ts';
import { callerLookup } from '../src/callers.ts';
import { RoutewayPrices } from '../src/prices.ts';
import { CallLog } from '../src/recorder.ts';
import { Setups } from '../src/setups.ts';
import { WindowSaver } from '../src/windows.ts';
import { listen, newToken, OWNER } from '../../mcp/test/db-fixture.ts';

export { listen, OWNER, PGLITE_START_MS, testDb } from '../../mcp/test/db-fixture.ts';
export const MASTER = randomBytes(32);
const AT = '2026-10-26T00:00:00.000Z';

export async function addBox(db: Database, agent: string): Promise<string> {
  const signing = generateKeyPairSync('ed25519');
  const signingKey = rawPublicKey(signing.publicKey);
  await db.insert(schema.agents).values({ id: agent, owner: OWNER, host: `${agent.toLowerCase()}.tail0000.ts.net`, name: 'Lisa', addedAt: AT, slug: agent.toLowerCase() });
  await agentKeyStore(() => db).enroll({ agent, owner: OWNER, keyId: agentKeyId(signingKey), signingKey, enrolledBy: 'user_01TEST', enrolledAt: AT });
  const token = newToken();
  await db.update(schema.agentKeys).set({ mcpTokenHash: tokenHashOf(token) }).where(eq(schema.agentKeys.agent, agent));
  return token;
}

export async function addRemote(db: Database, agent: string): Promise<void> {
  await db.insert(schema.agents).values({ id: agent, owner: OWNER, kind: 'remote', host: null, name: 'Dashboard', addedAt: AT, slug: agent.toLowerCase() });
}

export async function addKey(db: Database, agent: string, scopes: TokenScope[]): Promise<{ key: string; id: string }> {
  const made = await createAgentToken(db, { owner: OWNER, agent, label: 'Dashboard', createdBy: 'user_01TEST', now: Date.parse(AT), scopes });
  return { key: made.token, id: made.row.id };
}

export async function addConnection(db: Database, id: string, provider: string, secret: ModelSecret, model = ''): Promise<void> {
  await db.insert(schema.modelConnections).values({ id, owner: OWNER, provider, label: `${provider} account`, model, secret: sealModelSecret(MASTER, { owner: OWNER, id }, secret), createdBy: 'user_01TEST', createdAt: AT, updatedAt: AT });
}

export async function setRoute(db: Database, route: ModelRoute, agent: string | null = null): Promise<void> {
  await db.insert(schema.modelRoutes).values({ id: `route${String(randomInt(100_000, 999_999))}`, owner: OWNER, agent, route: routeText(route), updatedBy: 'user_01TEST', updatedAt: AT });
}

export interface TestApp {
  base: string;
  deps: GatewayAppDeps;
  close: () => Promise<void>;
}

export async function startApp(db: Database, upstreams: Upstreams, get: FetchLike = fetch, now = Date.now): Promise<TestApp> {
  const deps: GatewayAppDeps = {
    callerOf: callerLookup(() => db),
    askersMayPick: (owner, users) => askersMayUseGateway(db, owner, users),
    video: { db: () => db, key: MASTER, fetch: get, now },
    setups: new Setups({ db: () => db, key: MASTER, fetch: get, now }),
    calls: new CallLog(() => db, 10),
    windows: new WindowSaver(() => db),
    routeway: new RoutewayPrices(() => Promise.reject(new Error('no Routeway in tests'))),
    now: Date.now,
    upstreams,
  };
  const { base, close } = await listen((req, res) => {
    handleRequest(req, res, deps);
  });
  return { base, deps, close };
}
