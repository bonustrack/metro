import { sql } from 'drizzle-orm';
import { bigint, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { organizations } from './schema.js';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    avatar: text('avatar'),
    updatedAt: text('updated_at').notNull(),
    email: text('email'),
    name: text('name'),
    picture: text('picture'),
    createdAt: text('created_at'),
    lastLoginAt: text('last_login_at'),
    status: text('status'),
    lastOrganization: text('last_organization'),
  },
  (t) => [uniqueIndex('users_email_idx').on(sql`lower(${t.email})`)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    organization: text('organization').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'admin' | 'member'>().notNull(),
    addedBy: text('added_by'),
    newsRead: integer('news_read'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('memberships_organization_user_idx').on(t.organization, t.userId), index('memberships_user_idx').on(t.userId)],
);
