import type { SkillThread } from '@metro-labs/core/skill-use';
import { bigint, boolean, index, integer, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { agents, organizations } from './schema.js';

export type MemoryKind = 'agent' | 'routine' | 'person' | 'import';

export type MemoryOrigin = 'box' | 'key';

export const memoryStores = pgTable(
  'memory_stores',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [uniqueIndex('memory_stores_slug_idx').on(t.owner, t.slug)],
);

export const memoryStoreAgents = pgTable(
  'memory_store_agents',
  {
    store: text('store').notNull().references(() => memoryStores.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    policy: text('policy').notNull().default('{}'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.store, t.agent] }), index('memory_store_agents_agent_idx').on(t.agent)],
);

export const memoryNotes = pgTable(
  'memory_notes',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').references(() => agents.id, { onDelete: 'set null' }),
    store: text('store').references(() => memoryStores.id, { onDelete: 'cascade' }),
    pathHash: text('path_hash').notNull(),
    path: text('path').notNull(),
    revision: integer('revision').notNull(),
    size: integer('size').notNull(),
    deleted: boolean('deleted').notNull().default(false),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    updatedBy: text('updated_by'),
    updatedKind: text('updated_kind').$type<MemoryKind>().notNull(),
  },
  (t) => [
    uniqueIndex('memory_notes_path_idx').on(t.agent, t.pathHash),
    uniqueIndex('memory_notes_seq_idx').on(t.agent, t.seq),
    uniqueIndex('memory_notes_store_path_idx').on(t.store, t.pathHash),
    uniqueIndex('memory_notes_store_seq_idx').on(t.store, t.seq),
  ],
);

export const memoryRevisions = pgTable(
  'memory_revisions',
  {
    note: text('note').notNull().references(() => memoryNotes.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    content: text('content'),
    size: integer('size').notNull(),
    sha256: text('sha256'),
    deleted: boolean('deleted').notNull().default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    createdBy: text('created_by'),
    kind: text('kind').$type<MemoryKind>().notNull(),
    origin: text('origin').$type<MemoryOrigin>(),
    token: text('token'),
    thread: text('thread').$type<SkillThread>(),
    agent: text('agent'),
  },
  (t) => [primaryKey({ columns: [t.note, t.revision] })],
);

export const memoryImports = pgTable('memory_imports', {
  agent: text('agent').primaryKey().references(() => agents.id, { onDelete: 'cascade' }),
  owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  answer: text('answer').notNull(),
  imported: integer('imported').notNull(),
  refused: integer('refused').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

export const memoryReads = pgTable(
  'memory_reads',
  {
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    note: text('note').notNull(),
    day: text('day').notNull(),
    reads: integer('reads').notNull(),
    lastAt: bigint('last_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.agent, t.note, t.day] })],
);
