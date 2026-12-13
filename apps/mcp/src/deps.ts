import type { FetchLike } from '@metro-labs/core/stations/oauth';
import type { AgentAuth } from '@metro-labs/connectors/agent-auth';
import type { AskerAccess, GrantItem } from '@metro-labs/connectors/db/asker-access';
import type { AgentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import type { AgentNames } from '@metro-labs/connectors/db/agent-names';
import type { AgentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import type { ConnectorDeliveryStore } from '@metro-labs/connectors/db/connector-delivery';
import type { CatalogueDeps } from '@metro-labs/connectors/catalogue-auth';
import type { EventStore } from '@metro-labs/connectors/db/connector-events';
import type { SubscriptionStore } from '@metro-labs/connectors/db/connector-subscriptions';
import type { ApprovalStore } from '@metro-labs/connectors/db/mcp-approvals';
import type { Database } from '@metro-labs/connectors/db/database';
import type { ApprovalPush } from './approval-push.js';
import type { Builtins } from './builtin-skills.js';
import type { CallRecorder } from './call-log.js';
import type { Flights } from './flights.js';
import type { MemoryService } from './memory-store.js';
import type { Favicons } from '@metro-labs/connectors/favicons';
import type { OauthDeps } from './oauth/flow.js';
import type { Receivers } from './receivers.js';
import type { SkillStore } from './skill-store.js';
import type { TokenStore } from './token.js';
import type { ToolLists } from './tool-lists.js';
import type { Waiters } from './waiters.js';

export interface PeopleAccess {
  askers: (owner: string, users: readonly string[]) => Promise<AskerAccess | null>;
  audience: (owner: string, item: GrantItem) => Promise<string[] | null>;
  asked: (owner: string, agent: string, approvals: readonly string[]) => Promise<Map<string, string[] | null>>;
}

export interface McpDeps {
  key: Buffer;
  db: () => Database;
  publicHost: string;
  tokens: TokenStore;
  oauth: OauthDeps;
  keys: Pick<AgentKeyStore, 'find'>;
  names: (owner: string, agent: string) => Promise<AgentNames>;
  orgSlug: (owner: string) => Promise<string | null>;
  nonces: AgentNonceStore;
  auth: AgentAuth;
  store: Pick<ConnectorDeliveryStore, 'assigned' | 'refresh'>;
  approvals: ApprovalStore;
  push: ApprovalPush;
  people: PeopleAccess;
  subscriptions: SubscriptionStore;
  events: EventStore;
  receivers: Receivers;
  catalogue: CatalogueDeps;
  calls: CallRecorder;
  skills: SkillStore;
  builtins: Builtins;
  memory: MemoryService;
  waiters: Waiters;
  toolLists: ToolLists;
  favicons: Favicons;
  refreshes: Flights<undefined>;
  fetch: FetchLike;
  callFetch: FetchLike;
  now: () => number;
  listWaitMs: number;
  approvalHoldMs: number;
  approvalPollMs: number;
  inboxHoldMs: number;
  inboxCheckMs: number;
}
