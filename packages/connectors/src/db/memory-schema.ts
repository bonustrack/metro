import { bigint, boolean, integer, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { agents, organizations } from './schema.js';

export type MemoryKind = 'agent' | 'routine' | 'person' | 'import';

export const memoryNotes = pgTable(
  'memory_notes',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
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
  (t) => [uniqueIndex('memory_notes_path_idx').on(t.agent, t.pathHash), uniqueIndex('memory_notes_seq_idx').on(t.agent, t.seq)],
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
