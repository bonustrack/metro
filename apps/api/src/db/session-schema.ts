import { sql } from 'drizzle-orm';
import { bigint, index, integer, pgTable, primaryKey, text, uniqueIndex, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { agents, organizations } from '@metro-labs/connectors/db/schema';

export type SessionKind = 'main' | 'chat' | 'other' | 'worker' | 'file';

export const agentSessions = pgTable(
  'agent_sessions',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    session: text('session').notNull(),
    kind: text('kind').$type<SessionKind>().notNull(),
    chat: text('chat'),
    parent: text('parent').references((): AnyPgColumn => agentSessions.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    size: bigint('size', { mode: 'number' }).notNull().default(0),
    compactAt: bigint('compact_at', { mode: 'number' }),
    startedAt: bigint('started_at', { mode: 'number' }),
    lastAt: bigint('last_at', { mode: 'number' }),
    title: text('title'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('agent_sessions_path_idx').on(t.agent, t.path),
    index('agent_sessions_updated_idx').on(t.agent, t.updatedAt.desc(), t.id),
    index('agent_sessions_session_idx').on(t.agent, t.session),
    index('agent_sessions_chat_idx').on(t.chat).where(sql`${t.chat} IS NOT NULL`),
    index('agent_sessions_parent_idx').on(t.parent).where(sql`${t.parent} IS NOT NULL`),
  ],
);

export const sessionChunks = pgTable(
  'session_chunks',
  {
    session: text('session').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    start: bigint('start', { mode: 'number' }).notNull(),
    bytes: integer('bytes').notNull(),
    sha256: text('sha256').notNull(),
    body: text('body').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.session, t.seq] })],
);

export const agentLedgers = pgTable('agent_ledgers', {
  agent: text('agent').primaryKey().references(() => agents.id, { onDelete: 'cascade' }),
  owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  ledger: text('ledger').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});
