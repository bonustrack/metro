import { bigint, boolean, foreignKey, index, integer, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { agents, organizations } from './schema.js';

export const skillSources = pgTable(
  'skill_sources',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    repository: text('repository').notNull(),
    ref: text('ref').notNull(),
    folder: text('folder').notNull(),
    token: text('token').notNull(),
    repositoryId: bigint('repository_id', { mode: 'number' }),
    commit: text('commit'),
    status: text('status').$type<'pending' | 'ok' | 'error'>().notNull().default('pending'),
    problem: text('problem'),
    syncedAt: bigint('synced_at', { mode: 'number' }),
    createdBy: text('created_by').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    nextAt: bigint('next_at', { mode: 'number' }).notNull().default(0),
    claimedUntil: bigint('claimed_until', { mode: 'number' }).notNull().default(0),
  },
  (t) => [index('skill_sources_owner_idx').on(t.owner), index('skill_sources_next_idx').on(t.nextAt)],
);

export const skills = pgTable(
  'skills',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    origin: text('origin').$type<'page' | 'github' | 'import'>().notNull(),
    source: text('source').references(() => skillSources.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('skills_owner_name_idx').on(t.owner, t.name), index('skills_source_idx').on(t.source)],
);

export const skillRevisions = pgTable(
  'skill_revisions',
  {
    skill: text('skill').notNull().references(() => skills.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    createdBy: text('created_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.skill, t.revision] })],
);

export const skillFiles = pgTable(
  'skill_files',
  {
    skill: text('skill').notNull(),
    revision: integer('revision').notNull(),
    path: text('path').notNull(),
    sha256: text('sha256').notNull(),
    size: integer('size').notNull(),
    executable: boolean('executable').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.skill, t.revision, t.path] }),
    foreignKey({ columns: [t.skill, t.revision], foreignColumns: [skillRevisions.skill, skillRevisions.revision] }).onDelete('cascade'),
    index('skill_files_sha256_idx').on(t.sha256),
  ],
);

export const skillBlobs = pgTable(
  'skill_blobs',
  {
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    sha256: text('sha256').notNull(),
    body: text('body').notNull(),
    size: integer('size').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.sha256] }), index('skill_blobs_created_idx').on(t.createdAt)],
);

export const skillAgents = pgTable(
  'skill_agents',
  {
    skill: text('skill').notNull().references(() => skills.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.skill, t.agent] }), index('skill_agents_agent_idx').on(t.agent)],
);
