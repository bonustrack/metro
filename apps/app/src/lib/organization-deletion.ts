import type { OrganizationDeletion } from '@metro-labs/client/api/admin';

export interface HeldLine {
  key: string;
  label: string;
  count: number;
}

const SHOWN_ELSEWHERE = new Set(['memberships', 'agents']);

const WORDS: readonly (readonly [string, string])[] = [
  ['connectors', 'Connectors'],
  ['connector_subscriptions', 'Connector event subscriptions'],
  ['connector_events', 'Connector events not delivered yet'],
  ['mcp_approvals', 'Connector approvals'],
  ['mcp_calls', 'Connector calls in Activity'],
  ['agent_tokens', 'Access keys'],
  ['agent_keys', 'Agent sign-in keys'],
  ['agent_nonces', 'Recent signed agent requests'],
  ['oauth_grants', 'Apps signed in with Metro'],
  ['push_outbox', 'Phone notifications'],
  ['skills', 'Skills'],
  ['skill_sources', 'GitHub skill sources'],
  ['skill_blobs', 'Skill files'],
  ['chats', 'Chats'],
  ['agent_sessions', 'Session files'],
  ['agent_ledgers', 'Agent session states'],
  ['memory_notes', 'Memory notes'],
  ['memory_imports', 'Memory imports'],
  ['roles', 'Roles'],
  ['item_grants', 'Sharing settings'],
  ['member_tokens', "Members' own keys"],
  ['model_connections', 'Model accounts'],
  ['model_routes', 'Gateway routes'],
  ['model_hosts', 'ChatGPT host id'],
  ['model_calls', 'Gateway calls in Usage'],
  ['model_windows', 'Model usage windows'],
  ['aws_connections', 'AWS connections'],
  ['aws_external_ids', 'AWS external id'],
];

const KNOWN = new Set(WORDS.map(([key]) => key));

export function heldLines(counts: Record<string, number>): HeldLine[] {
  const known = WORDS.flatMap(([key, label]) => ((counts[key] ?? 0) > 0 ? [{ key, label, count: counts[key] ?? 0 }] : []));
  const other = Object.entries(counts).reduce((sum, [key, count]) => (KNOWN.has(key) || SHOWN_ELSEWHERE.has(key) ? sum : sum + count), 0);
  return other > 0 ? [...known, { key: 'other', label: 'Other records', count: other }] : known;
}

export const organizationLabel = (view: OrganizationDeletion): string => view.organization.name ?? view.organization.slug;

export const memberTitle = (member: OrganizationDeletion['members'][number]): string => member.email ?? member.name ?? 'Member without an email';

export const DELETE_NOTE = 'Deleting removes the organization and everything listed here in one step. Its members keep their Metro account. Nothing outside Metro is touched: an AWS role in a connected account stays there until you remove it in AWS.';

export const AGENTS_NOTE = 'Its agents are listed above. Move each one to another organization from its Settings, or delete it, then come back.';

export const deleteLines = (name: string): string[] => [
  `${name} is deleted at once, with everything this page lists. Its members lose access to it and keep their Metro account.`,
  'Nothing outside Metro is touched: an AWS role in a connected account stays there.',
  'This cannot be undone.',
];
