export type ConnectorTab = 'agents' | 'settings';

export type MachineTab = 'files' | 'access' | 'settings';

export type Selection =
  | { kind: 'none' }
  | { kind: 'servers' }
  | { kind: 'settings' }
  | { kind: 'terms-of-use' }
  | { kind: 'privacy-policy' }
  | { kind: 'delete-account' }
  | { kind: 'admin' }
  | { kind: 'admin-users' }
  | { kind: 'admin-organizations' }
  | { kind: 'admin-agents' }
  | { kind: 'admin-user'; id: string }
  | { kind: 'admin-organization'; id: string }
  | { kind: 'launch' }
  | { kind: 'activity'; agent?: string }
  | { kind: 'members' }
  | { kind: 'organization' }
  | { kind: 'menu' }
  | { kind: 'about' }
  | { kind: 'whats-new' }
  | { kind: 'all-changes' }
  | { kind: 'machines' }
  | { kind: 'machine'; id: string; tab?: MachineTab; path?: string }
  | { kind: 'org-connectors' }
  | { kind: 'org-connector'; id: string; tab?: ConnectorTab; agent?: string }
  | { kind: 'org-connector-new' }
  | { kind: 'org-models' }
  | { kind: 'org-route' }
  | { kind: 'org-usage' }
  | { kind: 'org-model'; id: string }
  | { kind: 'org-model-add'; provider?: string }
  | { kind: 'org-model-sign-in'; id: string }
  | { kind: 'org-role'; id: string }
  | { kind: 'org-member'; id: string }
  | { kind: 'org-access' }
  | { kind: 'org-skills' }
  | { kind: 'org-skill'; id: string }
  | { kind: 'org-skill-revision'; id: string; revision: number }
  | { kind: 'org-skill-sources' }
  | { kind: 'org-skill-source-new' }
  | { kind: 'org-skills-copy' }
  | { kind: 'org-memory' }
  | { kind: 'org-memory-store'; id: string; file: string | null }
  | { kind: 'org-memory-note-new'; id: string }
  | { kind: 'app-connect'; grant: string }
  | { kind: 'access' }
  | { kind: 'access-approval'; id: string }
  | { kind: 'chat-home' }
  | { kind: 'org-scheduled' }
  | { kind: 'org-routine-new'; agent?: string }
  | { kind: 'org-routine'; id: string; edit?: true }
  | { kind: 'chat-new'; agent?: string }
  | { kind: 'chat'; id: string; worker?: string; message?: string }
  | { kind: 'shared-chat'; id: string }
  | { kind: 'home'; project: string }
  | { kind: 'approval'; project: string; id: string }
  | { kind: 'run'; project: string; view?: RunView; id?: string }
  | { kind: 'agent-settings'; project: string }
  | { kind: 'agent-access'; project: string }
  | { kind: 'terminal'; project: string }
  | { kind: 'model'; project: string }
  | { kind: 'chats'; project: string }
  | { kind: 'station'; project: string; accountId: string; rule?: string }
  | { kind: 'tools'; project: string; connector?: string }
  | { kind: 'sessions'; project: string; claudeProject: string | null; id: string | null }
  | { kind: 'memory'; project: string; claudeProject: string | null; file: string | null }
  | { kind: 'claude'; project: string }
  | { kind: 'skills'; project: string }
  | { kind: 'scheduled'; project: string }
  | { kind: 'scheduled-job'; project: string; id: string }
  | { kind: 'add-chat'; project: string; station?: string }
  | { kind: 'backup'; project: string }
  | { kind: 'agent-profile'; project: string }
  | { kind: 'access-keys'; project: string }
  | { kind: 'agent-activity'; project: string };

export type RunView = 'session' | 'about' | 'worker' | 'event';

export function selectionProject(selection: Selection): string | null {
  return 'project' in selection ? selection.project : null;
}
