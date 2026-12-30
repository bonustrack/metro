import { sql } from 'drizzle-orm';
import type { SkillThread, SkillUseBy } from '@metro-labs/core/skill-use';
import { bigint, bigserial, boolean, index, integer, pgTable, primaryKey, real, smallint, text, uniqueIndex } from 'drizzle-orm/pg-core';

export const organizations = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name'),
    avatar: text('avatar'),
    ownStatuses: boolean('own_statuses').notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('organizations_slug_idx').on(t.slug)],
);

export const agents = pgTable(
  'agents',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    kind: text('kind').notNull().default('box'),
    host: text('host'),
    name: text('name'),
    addedAt: text('added_at').notNull(),
    avatar: text('avatar'),
    slug: text('slug'),
    memoryRoutineAt: text('memory_routine_at'),
  },
  (t) => [uniqueIndex('agents_owner_host_idx').on(t.owner, t.host), uniqueIndex('agents_owner_slug_idx').on(t.owner, t.slug)],
);

export const connectors = pgTable(
  'connectors',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    auth: text('auth').notNull(),
    policy: text('policy'),
    secret: text('secret'),
    createdBy: text('created_by').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    detail: text('detail'),
    authGeneration: text('auth_generation'),
  },
  (t) => [index('connectors_owner_idx').on(t.owner)],
);

export const connectorTools = pgTable('connector_tools', {
  connector: text('connector').primaryKey().references(() => connectors.id, { onDelete: 'cascade' }),
  tools: text('tools'),
  icons: text('icons'),
  events: text('events'),
  listedAt: bigint('listed_at', { mode: 'number' }),
  failureCode: text('failure_code'),
  failure: text('failure'),
  failedAt: bigint('failed_at', { mode: 'number' }),
});

export const connectorAgents = pgTable(
  'connector_agents',
  {
    connector: text('connector').notNull().references(() => connectors.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    policy: text('policy'),
    createdBy: text('created_by').notNull(),
    createdAt: text('created_at').notNull(),
    events: text('events').notNull().default('[]'),
    senders: text('senders').notNull().default('["*"]'),
  },
  (t) => [primaryKey({ columns: [t.connector, t.agent] }), index('connector_agents_agent_idx').on(t.agent)],
);

export const connectorSubscriptions = pgTable(
  'connector_subscriptions',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    connector: text('connector').notNull().references(() => connectors.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    secret: text('secret').notNull(),
    cursor: text('cursor'),
    sender: text('sender'),
    status: text('status').notNull().default('pending'),
    error: text('error'),
    failures: integer('failures').notNull().default(0),
    signedIn: text('signed_in').notNull(),
    nextAt: bigint('next_at', { mode: 'number' }).notNull().default(0),
    claimedUntil: bigint('claimed_until', { mode: 'number' }).notNull().default(0),
  },
  (t) => [uniqueIndex('connector_subscriptions_key_idx').on(t.connector, t.agent, t.event), index('connector_subscriptions_agent_idx').on(t.agent)],
);

export const connectorEvents = pgTable(
  'connector_events',
  {
    id: text('id').primaryKey(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    owner: text('owner').notNull(),
    connector: text('connector').notNull().references(() => connectors.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    subscription: text('subscription').notNull(),
    event: text('event').notNull(),
    eventId: text('event_id').notNull(),
    body: text('body'),
    receivedAt: bigint('received_at', { mode: 'number' }).notNull(),
    deliveredAt: bigint('delivered_at', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('connector_events_key_idx').on(t.subscription, t.eventId),
    index('connector_events_waiting_idx').on(t.agent, t.seq).where(sql`${t.body} IS NOT NULL`),
    index('connector_events_received_idx').on(t.receivedAt),
  ],
);

export const agentKeys = pgTable(
  'agent_keys',
  {
    agent: text('agent').primaryKey().references(() => agents.id, { onDelete: 'cascade' }),
    owner: text('owner').notNull(),
    keyId: text('key_id').notNull(),
    signingKey: text('signing_key').notNull(),
    enrolledBy: text('enrolled_by').notNull(),
    enrolledAt: text('enrolled_at').notNull(),
    mcpTokenHash: text('mcp_token_hash'),
  },
  (t) => [uniqueIndex('agent_keys_key_id_idx').on(t.keyId), uniqueIndex('agent_keys_mcp_token_hash_idx').on(t.mcpTokenHash).where(sql`${t.mcpTokenHash} IS NOT NULL`)],
);

export const agentTokens = pgTable(
  'agent_tokens',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent').notNull().references(() => agents.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    lastUsedAt: bigint('last_used_at', { mode: 'number' }),
    revokedAt: bigint('revoked_at', { mode: 'number' }),
    scopes: text('scopes').array().notNull().default(sql`'{connectors}'`),
  },
  (t) => [uniqueIndex('agent_tokens_token_hash_idx').on(t.tokenHash), index('agent_tokens_agent_idx').on(t.agent, t.createdAt)],
);

export const memberTokens = pgTable(
  'member_tokens',
  {
    id: text('id').primaryKey(),
    owner: text('owner')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    membership: text('membership').notNull(),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopes: text('scopes').array().notNull().default(sql`'{connectors}'`),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    lastUsedAt: bigint('last_used_at', { mode: 'number' }),
    revokedAt: bigint('revoked_at', { mode: 'number' }),
  },
  (t) => [uniqueIndex('member_tokens_token_hash_idx').on(t.tokenHash), index('member_tokens_membership_idx').on(t.membership, t.createdAt)],
);

export const agentNonces = pgTable(
  'agent_nonces',
  {
    keyId: text('key_id').notNull(),
    nonce: text('nonce').notNull(),
    owner: text('owner').notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.nonce] }), index('agent_nonces_owner_idx').on(t.owner), index('agent_nonces_expiry_idx').on(t.expiresAt)],
);

export const agentNonceGuard = pgTable('agent_nonce_guard', { id: text('id').primaryKey() });

export const mcpApprovals = pgTable(
  'mcp_approvals',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent').references(() => agents.id, { onDelete: 'cascade' }),
    userId: text('user_id'),
    connector: text('connector').notNull(),
    tool: text('tool').notNull(),
    argsDigest: text('args_digest').notNull(),
    preview: text('preview').notNull(),
    state: text('state').notNull(),
    requestedAt: bigint('requested_at', { mode: 'number' }).notNull(),
    answeredAt: bigint('answered_at', { mode: 'number' }),
    deliveredAt: bigint('delivered_at', { mode: 'number' }),
    origin: text('origin'),
    token: text('token'),
  },
  (t) => [
    index('mcp_approvals_agent_state_idx').on(t.agent, t.state),
    uniqueIndex('mcp_approvals_pending_idx')
      .on(sql`coalesce(${t.agent}, '')`, sql`coalesce(${t.userId}, '')`, t.connector, t.tool, t.argsDigest, sql`coalesce(${t.token}, '')`)
      .where(sql`${t.state} = 'pending'`),
    index('mcp_approvals_user_idx').on(t.userId).where(sql`${t.userId} IS NOT NULL`),
  ],
);

export const mcpCalls = pgTable(
  'mcp_calls',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent'),
    userId: text('user_id'),
    agentName: text('agent_name'),
    connector: text('connector'),
    connectorKey: text('connector_key').notNull(),
    connectorName: text('connector_name'),
    tool: text('tool').notNull(),
    outcome: text('outcome').notNull(),
    ms: integer('ms').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
    kind: text('kind').notNull().default('call'),
  },
  (t) => [index('mcp_calls_owner_at_idx').on(t.owner, t.at.desc(), t.id.desc())],
);

export const skillUses = pgTable(
  'skill_uses',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent'),
    userId: text('user_id'),
    agentName: text('agent_name'),
    skill: text('skill').notNull(),
    skillName: text('skill_name').notNull(),
    revision: integer('revision').notNull(),
    origin: text('origin').$type<'box' | 'key'>().notNull(),
    token: text('token'),
    thread: text('thread').$type<SkillThread>(),
    by: text('by').$type<SkillUseBy>().notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (t) => [index('skill_uses_owner_at_idx').on(t.owner, t.at.desc(), t.id.desc()), index('skill_uses_owner_skill_at_idx').on(t.owner, t.skill, t.at.desc())],
);

export const modelConnections = pgTable(
  'model_connections',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    provider: text('provider').notNull(),
    label: text('label').notNull(),
    model: text('model').notNull().default(''),
    region: text('region').notNull().default(''),
    zdr: boolean('zdr').notNull().default(false),
    secret: text('secret'),
    detail: text('detail'),
    revision: integer('revision').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('model_connections_owner_idx').on(t.owner)],
);

export const modelRoutes = pgTable(
  'model_routes',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent').references(() => agents.id, { onDelete: 'cascade' }),
    route: text('route').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('model_routes_default_idx').on(t.owner).where(sql`${t.agent} IS NULL`),
    uniqueIndex('model_routes_agent_idx').on(t.agent).where(sql`${t.agent} IS NOT NULL`),
  ],
);

export const modelHosts = pgTable('model_hosts', {
  owner: text('owner').primaryKey(),
  chatgptHostId: text('chatgpt_host_id').notNull(),
});

export const modelCalls = pgTable(
  'model_calls',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    agent: text('agent'),
    userId: text('user_id'),
    agentName: text('agent_name'),
    origin: text('origin').notNull(),
    token: text('token'),
    lane: text('lane').notNull(),
    kind: text('kind').notNull(),
    connection: text('connection'),
    provider: text('provider'),
    model: text('model').notNull(),
    attempt: smallint('attempt').notNull(),
    outcome: text('outcome').notNull(),
    status: smallint('status').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheWrite5mTokens: integer('cache_write_5m_tokens').notNull(),
    cacheWrite1hTokens: integer('cache_write_1h_tokens').notNull(),
    costMicros: bigint('cost_micros', { mode: 'number' }),
    ms: integer('ms').notNull(),
    firstTokenMs: integer('first_token_ms'),
    at: bigint('at', { mode: 'number' }).notNull(),
    effort: text('effort'),
    chat: text('chat'),
    worker: text('worker'),
    parent: text('parent'),
    held: text('held'),
  },
  (t) => [
    index('model_calls_owner_at_idx').on(t.owner, t.at.desc(), t.id.desc()),
    index('model_calls_owner_agent_at_idx').on(t.owner, t.agent, t.at.desc()),
    index('model_calls_owner_connection_at_idx').on(t.owner, t.connection, t.at.desc()),
    index('model_calls_chat_idx').on(t.owner, t.chat).where(sql`${t.chat} IS NOT NULL`),
  ],
);

export const modelWindows = pgTable(
  'model_windows',
  {
    owner: text('owner').notNull(),
    connection: text('connection').notNull(),
    label: text('label').notNull(),
    used: real('used'),
    resetAt: bigint('reset_at', { mode: 'number' }),
    detail: text('detail'),
    at: bigint('at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ name: 'model_windows_pk', columns: [t.connection, t.label] }), index('model_windows_owner_idx').on(t.owner)],
);

export const oauthGrantColumns = () => ({
  id: text('id').primaryKey(),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  state: text('state'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  owner: text('owner'),
  agent: text('agent').references(() => agents.id, { onDelete: 'cascade' }),
  createdBy: text('created_by'),
  codeHash: text('code_hash'),
});

export const oauthGrantAccessColumns = () => ({ scopes: text('scopes').array(), membership: text('membership') });

export const oauthGrants = pgTable(
  'oauth_grants',
  { ...oauthGrantColumns(), ...oauthGrantAccessColumns(), requested: text('requested').array() },
  (t) => [uniqueIndex('oauth_grants_code_hash_idx').on(t.codeHash), index('oauth_grants_expires_idx').on(t.expiresAt)],
);

export const pushOutboxColumns = () => ({
  id: text('id').primaryKey(),
  owner: text('owner').notNull(),
  agent: text('agent'),
  approval: text('approval').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  url: text('url').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  nextAt: bigint('next_at', { mode: 'number' }).notNull(),
  sentAt: bigint('sent_at', { mode: 'number' }),
  attempts: integer('attempts').notNull().default(0),
});

export const pushOutbox = pgTable(
  'push_outbox',
  { ...pushOutboxColumns(), audience: text('audience'), userId: text('user_id') },
  (t) => [
    uniqueIndex('push_outbox_approval_idx').on(sql`coalesce(${t.agent}, '')`, sql`coalesce(${t.userId}, '')`, t.approval),
    index('push_outbox_due_idx').on(t.nextAt).where(sql`${t.sentAt} IS NULL`),
    index('push_outbox_created_idx').on(t.createdAt),
  ],
);
