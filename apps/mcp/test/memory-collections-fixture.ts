import type { ConnectorPolicy } from '@metro-labs/http/connector-policy';
import type { Database } from '@metro-labs/connectors/db/database';
import { memoryStoreAgents, memoryStores } from '@metro-labs/connectors/db/memory-schema';
import { OWNER } from './helpers.ts';
import { AT } from './memory-fixture.ts';

export const HANDBOOK = 'store000001';
export const CLIENTS = 'store000002';

export async function addStore(db: Database, id: string, slug: string, name: string, description = '', owner = OWNER): Promise<void> {
  await db.insert(memoryStores).values({ id, owner, name, slug, description, createdAt: AT, createdBy: 'user_01TEST' });
}

export async function give(db: Database, store: string, agent: string, policy: ConnectorPolicy = {}): Promise<void> {
  await db.insert(memoryStoreAgents).values({ store, agent, policy: JSON.stringify(policy), createdAt: AT, createdBy: 'user_01TEST' });
}
