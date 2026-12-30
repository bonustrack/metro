import type { Selection } from '@metro-labs/client/selection';

export type RemoteTabId = 'connectors' | 'memory' | 'keys' | 'gateway' | 'activity' | 'access';

interface RemoteTab {
  id: RemoteTabId;
  label: string;
  target: (project: string) => Selection;
}

export const REMOTE_TABS: readonly RemoteTab[] = [
  { id: 'connectors', label: 'Connectors', target: (project) => ({ kind: 'home', project }) },
  { id: 'memory', label: 'Memory', target: (project) => ({ kind: 'memory', project, claudeProject: null, file: null }) },
  { id: 'keys', label: 'Access keys', target: (project) => ({ kind: 'access-keys', project }) },
  { id: 'gateway', label: 'Gateway', target: (project) => ({ kind: 'model', project }) },
  { id: 'activity', label: 'Activity', target: (project) => ({ kind: 'agent-activity', project }) },
  { id: 'access', label: 'Access', target: (project) => ({ kind: 'agent-access', project }) },
];

export function remoteTabOf(selection: Selection): RemoteTabId {
  if (selection.kind === 'memory') return 'memory';
  if (selection.kind === 'access-keys') return 'keys';
  if (selection.kind === 'model') return 'gateway';
  if (selection.kind === 'agent-access') return 'access';
  return selection.kind === 'agent-activity' ? 'activity' : 'connectors';
}
