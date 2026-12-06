import type { Selection } from '@metro-labs/client/selection';

export interface SectionTab<T extends string = string> {
  value: T;
  label: string;
  target: Selection;
}

export type ConnectorsTab = 'connectors' | 'activity';

export const CONNECTORS_TABS: readonly SectionTab<ConnectorsTab>[] = [
  { value: 'connectors', label: 'Connectors', target: { kind: 'org-connectors' } },
  { value: 'activity', label: 'Activity', target: { kind: 'activity' } },
];

export type GatewayTab = 'accounts' | 'route';

export const GATEWAY_TABS: readonly SectionTab<GatewayTab>[] = [
  { value: 'accounts', label: 'Accounts', target: { kind: 'org-models' } },
  { value: 'route', label: 'Default route', target: { kind: 'org-route' } },
];

export type AdminTab = 'overview' | 'agents' | 'users' | 'organizations';

export const ADMIN_TABS: readonly SectionTab<AdminTab>[] = [
  { value: 'overview', label: 'Overview', target: { kind: 'admin' } },
  { value: 'agents', label: 'Agents', target: { kind: 'admin-agents' } },
  { value: 'users', label: 'Users', target: { kind: 'admin-users' } },
  { value: 'organizations', label: 'Organizations', target: { kind: 'admin-organizations' } },
];
