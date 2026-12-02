import { sql } from 'drizzle-orm';
import { bigint, boolean, foreignKey, index, integer, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { agents, organizations } from '@metro-labs/connectors/db/schema';

export * from '@metro-labs/connectors/db/schema';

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

export const awsConnections = pgTable(
  'aws_connections',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    accountId: text('account_id').notNull(),
    roleArn: text('role_arn').notNull(),
    addedAt: text('added_at').notNull(),
  },
  (t) => [uniqueIndex('aws_connections_owner_account_idx').on(t.owner, t.accountId)],
);

export const awsExternalIds = pgTable('aws_external_ids', {
  owner: text('owner').primaryKey(),
  externalId: text('external_id').notNull(),
  createdAt: text('created_at').notNull(),
});

export const pushDevices = pgTable(
  'push_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    token: text('token').notNull(),
    platform: text('platform').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    lastSeenAt: bigint('last_seen_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('push_devices_token_idx').on(t.token), index('push_devices_user_idx').on(t.userId, t.lastSeenAt)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    organization: text('organization').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'admin' | 'member'>().notNull(),
    addedBy: text('added_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('memberships_organization_user_idx').on(t.organization, t.userId), index('memberships_user_idx').on(t.userId)],
);

export const identities = pgTable(
  'identities',
  {
    provider: text('provider').$type<'google' | 'microsoft'>().notNull(),
    subject: text('subject').notNull(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    lastUsedAt: bigint('last_used_at', { mode: 'number' }),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] }), index('identities_user_idx').on(t.userId)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    method: text('method').$type<'google' | 'microsoft'>().notNull(),
    refreshHash: text('refresh_hash').notNull(),
    previousHash: text('previous_hash'),
    rotatedAt: bigint('rotated_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    lastUsedAt: bigint('last_used_at', { mode: 'number' }).notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
    revokedAt: bigint('revoked_at', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('auth_sessions_refresh_hash_idx').on(t.refreshHash),
    index('auth_sessions_previous_hash_idx').on(t.previousHash).where(sql`${t.previousHash} IS NOT NULL`),
    index('auth_sessions_user_idx').on(t.userId),
    index('auth_sessions_expires_idx').on(t.expiresAt),
  ],
);

export const authSpentTokens = pgTable(
  'auth_spent_tokens',
  {
    hash: text('hash').primaryKey(),
    session: text('session').notNull().references(() => authSessions.id, { onDelete: 'cascade' }),
    spentAt: bigint('spent_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('auth_spent_tokens_session_idx').on(t.session)],
);

export const chats = pgTable(
  'chats',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    title: text('title').notNull(),
    shared: text('shared').$type<'private' | 'organization'>().notNull().default('private'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('chats_owner_updated_idx').on(t.owner, t.updatedAt.desc(), t.id), index('chats_agent_idx').on(t.agent)],
);

export const chatMembers = pgTable(
  'chat_members',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    addedBy: text('added_by').notNull(),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.chat, t.userId] }), index('chat_members_user_idx').on(t.userId)],
);

export const chatPins = pgTable(
  'chat_pins',
  {
    userId: text('user_id').notNull(),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    pinnedAt: bigint('pinned_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.chat] }), index('chat_pins_chat_idx').on(t.chat)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    author: text('author'),
    replyTo: text('reply_to'),
    answeredBy: text('answered_by'),
    body: text('body').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('chat_messages_seq_idx').on(t.chat, t.seq), uniqueIndex('chat_messages_reply_idx').on(t.chat, t.replyTo)],
);

export const chatReads = pgTable(
  'chat_reads',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    seenSeq: integer('seen_seq').notNull(),
  },
  (t) => [primaryKey({ columns: [t.chat, t.userId] })],
);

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

export const skillImports = pgTable('skill_imports', {
  agent: text('agent').primaryKey().references(() => agents.id, { onDelete: 'cascade' }),
  answer: text('answer').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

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
