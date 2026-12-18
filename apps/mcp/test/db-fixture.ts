import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomInt } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database } from '@metro-labs/connectors/db/database';
import * as schema from '@metro-labs/connectors/db/schema';

export const PGLITE_START_MS = 60_000;
export const OWNER = 'org_01TESTOWNER000000';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'api', 'drizzle');
const TABLES = ['organizations', 'push_outbox', 'oauth_grants', 'model_calls', 'model_windows', 'mcp_calls', 'skill_uses', 'mcp_approvals', 'agent_nonces', 'agent_tokens', 'agent_keys', 'connector_agents', 'connectors', 'agents'];

export interface TestDb {
  db: Database;
  client: PGlite;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export async function testDb(): Promise<TestDb> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return {
    db,
    client,
    reset: async () => {
      await client.exec(`TRUNCATE ${TABLES.map((table) => `"${table}"`).join(', ')} CASCADE`);
    },
    close: async () => {
      await client.close();
    },
  };
}

export const newToken = (): string => `mcp_${randomBytes(32).toString('base64url')}`;

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const PORT_TRIES = 5;

const portTaken = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === 'EADDRINUSE';

async function bound(handler: Handler, tries = PORT_TRIES): Promise<Server> {
  const server = createServer(handler);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
    });
    return server;
  } catch (err) {
    if (tries <= 1 || !portTaken(err)) throw err;
    return bound(handler, tries - 1);
  }
}

export async function listen(handler: Handler): Promise<{ server: Server; base: string; close: () => Promise<void> }> {
  const server = await bound(handler);
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return { server, base, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}
