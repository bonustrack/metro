import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import type { ReportReason } from '@metro-labs/core/chat-report';
import type { ChatFieldKind, ChatPriority, ChatSortBy, ChatSortDirection } from '@metro-labs/core/chat-tags';
import type { RunState } from '@metro-labs/core/routine';
import { agents, organizations } from '@metro-labs/connectors/db/schema';
import { users } from '@metro-labs/connectors/db/member-schema';
import { roles } from '@metro-labs/connectors/db/role-schema';

export * from '@metro-labs/connectors/db/schema';
export * from '@metro-labs/connectors/db/skill-schema';
export * from '@metro-labs/connectors/db/memory-schema';
export * from '@metro-labs/connectors/db/role-schema';
export * from '@metro-labs/connectors/db/member-schema';
export * from '@metro-labs/connectors/db/session-schema';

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
    workersUntil: bigint('workers_until', { mode: 'number' }),
    session: text('session'),
    sessions: text('sessions'),
    project: text('project'),
    status: text('status'),
    priority: text('priority').$type<ChatPriority>(),
    public: boolean('public').notNull().default(false),
    orgAccess: text('org_access').$type<'read' | 'write'>().notNull().default('write'),
    budget: bigint('budget', { mode: 'number' }),
    stoppedSeq: integer('stopped_seq').notNull().default(0),
  },
  (t) => [index('chats_owner_updated_idx').on(t.owner, t.updatedAt.desc(), t.id), index('chats_agent_idx').on(t.agent)],
);

export const chatNotes = pgTable('chat_notes', {
  chat: text('chat').primaryKey().references(() => chats.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  revision: integer('revision').notNull(),
  agent: text('agent').notNull(),
  at: bigint('at', { mode: 'number' }).notNull(),
});

export const chatAgents = pgTable(
  'chat_agents',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    addedBy: text('added_by').notNull(),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
    cursor: integer('cursor').notNull().default(0),
    session: text('session'),
    sessions: text('sessions'),
    workersUntil: bigint('workers_until', { mode: 'number' }),
    wakeAt: bigint('wake_at', { mode: 'number' }),
    run: text('run'),
    runSeq: integer('run_seq'),
    runFor: text('run_for'),
    rechecks: integer('rechecks').notNull().default(0),
    tries: integer('tries').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.chat, t.agent] }), index('chat_agents_agent_idx').on(t.agent), index('chat_agents_wake_idx').on(t.wakeAt).where(sql`${t.wakeAt} is not null`)],
);

export const chatTags = pgTable(
  'chat_tags',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'project' | 'status' | 'label'>().notNull(),
    name: text('name').notNull(),
    createdBy: text('created_by'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('chat_tags_name_idx').on(t.owner, t.kind, sql`lower(${t.name})`)],
);

export const chatLabels = pgTable(
  'chat_labels',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    tag: text('tag').notNull().references(() => chatTags.id, { onDelete: 'cascade' }),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.chat, t.tag] }), index('chat_labels_tag_idx').on(t.tag)],
);

export const chatViews = pgTable(
  'chat_views',
  {
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    groupBy: text('group_by').$type<ChatFieldKind>(),
    sortBy: text('sort_by').$type<ChatSortBy>(),
    sortDir: text('sort_dir').$type<ChatSortDirection>(),
    agentOrder: text('agent_order'),
    sectionOrder: text('section_order'),
    modelFavorites: text('model_favorites'),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.userId] })],
);

export const chatMembers = pgTable(
  'chat_members',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    addedBy: text('added_by').notNull(),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
    access: text('access').$type<'read' | 'write'>().notNull().default('write'),
    guest: boolean('guest').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.chat, t.userId] }), index('chat_members_user_idx').on(t.userId)],
);

export const chatRoles = pgTable(
  'chat_roles',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    role: text('role').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    access: text('access').$type<'read' | 'write'>().notNull().default('write'),
    addedBy: text('added_by').notNull(),
    addedAt: bigint('added_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.chat, t.role] }), index('chat_roles_role_idx').on(t.role)],
);

export const chatPins = pgTable(
  'chat_pins',
  {
    userId: text('user_id').notNull(),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    pinnedAt: bigint('pinned_at', { mode: 'number' }).notNull(),
    position: integer('position'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.chat] }), index('chat_pins_chat_idx').on(t.chat)],
);

export type ChatRole = 'user' | 'assistant' | 'event' | 'aside';

export type AskedAgents = Record<string, string | null>;

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role').$type<ChatRole>().notNull(),
    author: text('author'),
    replyTo: text('reply_to'),
    answeredBy: text('answered_by'),
    body: text('body').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
    fromChat: text('from_chat'),
    hops: integer('hops'),
    agent: text('agent'),
    forUser: text('for_user'),
    asked: jsonb('asked').$type<AskedAgents>(),
  },
  (t) => [uniqueIndex('chat_messages_seq_idx').on(t.chat, t.seq), uniqueIndex('chat_messages_reply_agent_idx').on(t.chat, t.replyTo, sql`coalesce(${t.agent}, '')`), index('chat_messages_from_idx').on(t.fromChat, t.at).where(sql`${t.fromChat} is not null`)],
);

export const chatReports = pgTable(
  'chat_reports',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    message: text('message').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason').$type<ReportReason>().notNull(),
    body: text('body').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('chat_reports_once_idx').on(t.message, t.userId), index('chat_reports_at_idx').on(t.at), index('chat_reports_owner_idx').on(t.owner), index('chat_reports_chat_idx').on(t.chat), index('chat_reports_user_idx').on(t.userId)],
);

export const chatWorkers = pgTable(
  'chat_workers',
  {
    id: text('id').primaryKey(),
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    facts: text('facts').notNull(),
    reply: text('reply').notNull(),
    state: text('state').notNull(),
    startedAt: bigint('started_at', { mode: 'number' }).notNull(),
    endedAt: bigint('ended_at', { mode: 'number' }),
  },
  (t) => [index('chat_workers_chat_idx').on(t.chat, t.startedAt)],
);

export const chatReads = pgTable(
  'chat_reads',
  {
    chat: text('chat').notNull().references(() => chats.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    seenSeq: integer('seen_seq').notNull(),
    unread: boolean('unread').notNull().default(false),
    place: text('place'),
    placePart: integer('place_part').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.chat, t.userId] })],
);

export const routines = pgTable(
  'routines',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    rule: text('rule').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    paused: text('paused').$type<'maker_left' | 'no_server' | 'no_access'>(),
    nextAt: bigint('next_at', { mode: 'number' }),
    lastAt: bigint('last_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('routines_owner_idx').on(t.owner, t.createdAt), index('routines_due_idx').on(t.nextAt).where(sql`${t.enabled}`), index('routines_agent_idx').on(t.agent)],
);

export const routineRuns = pgTable(
  'routine_runs',
  {
    chat: text('chat').primaryKey().references(() => chats.id, { onDelete: 'cascade' }),
    routine: text('routine').notNull().references(() => routines.id, { onDelete: 'cascade' }),
    at: bigint('at', { mode: 'number' }).notNull(),
    state: text('state').$type<RunState>().notNull(),
    error: text('error'),
  },
  (t) => [index('routine_runs_routine_idx').on(t.routine, t.at.desc())],
);
