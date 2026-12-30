import { bigint, boolean, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { memoryStores } from './memory-schema.js';
import { agents, connectors, organizations } from './schema.js';
import { skills } from './skill-schema.js';

export type BuiltinRole = 'everyone';

export const roles = pgTable(
  'roles',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    builtin: text('builtin').$type<BuiltinRole>(),
    createdBy: text('created_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('roles_owner_idx').on(t.owner)],
);

export const roleMembers = pgTable(
  'role_members',
  {
    role: text('role').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    membership: text('membership').notNull(),
    addedBy: text('added_by'),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.role, t.membership] }), index('role_members_membership_idx').on(t.membership)],
);

export const itemGrants = pgTable(
  'item_grants',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    connector: text('connector').references(() => connectors.id, { onDelete: 'cascade' }),
    skill: text('skill').references(() => skills.id, { onDelete: 'cascade' }),
    store: text('store').references(() => memoryStores.id, { onDelete: 'cascade' }),
    machine: text('machine').references(() => agents.id, { onDelete: 'cascade' }),
    agent: text('agent').references(() => agents.id, { onDelete: 'cascade' }),
    gateway: boolean('gateway').notNull().default(false),
    role: text('role').references(() => roles.id, { onDelete: 'cascade' }),
    member: text('member'),
    policy: text('policy'),
    createdBy: text('created_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('item_grants_owner_idx').on(t.owner)],
);

export const itemBlocks = pgTable(
  'item_blocks',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    connector: text('connector').references(() => connectors.id, { onDelete: 'cascade' }),
    skill: text('skill').references(() => skills.id, { onDelete: 'cascade' }),
    store: text('store').references(() => memoryStores.id, { onDelete: 'cascade' }),
    machine: text('machine').references(() => agents.id, { onDelete: 'cascade' }),
    agent: text('agent').references(() => agents.id, { onDelete: 'cascade' }),
    gateway: boolean('gateway').notNull().default(false),
    member: text('member').notNull(),
    createdBy: text('created_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('item_blocks_owner_idx').on(t.owner)],
);
