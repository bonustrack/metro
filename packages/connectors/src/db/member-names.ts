import { sql, type SQL } from 'drizzle-orm';
import { users } from './member-schema.js';
import { agents } from './schema.js';

export interface CallerRow {
  owner: string;
  agent: string | null;
  userId: string | null;
}

export function callerName(row: CallerRow, max: number): SQL<string | null> {
  if (row.agent !== null) return sql<string | null>`(select left(coalesce(${agents.name}, ${agents.host}), ${max}) from ${agents} where ${agents.id} = ${row.agent} and ${agents.owner} = ${row.owner})`;
  return sql<string | null>`(select left(coalesce(nullif(trim(${users.name}), ''), ${users.email}), ${max}) from ${users} where ${users.id} = ${row.userId})`;
}
