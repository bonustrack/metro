import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import type { Selection } from '@metro-labs/client/selection';

type Kind = Selection['kind'];

export type ShellSectionId = 'agents' | 'machines' | 'chats' | 'connectors' | 'skills' | 'memory' | 'models' | 'projects' | 'organization' | 'whats-new' | 'about';

export interface ShellSection {
  id: ShellSectionId;
  label: string;
  target: Selection;
}

export const SHELL_SECTIONS: readonly ShellSection[] = [
  { id: 'chats', label: 'Chats', target: { kind: 'chat-home' } },
  { id: 'agents', label: 'Contacts', target: { kind: 'servers' } },
  { id: 'machines', label: 'Machines', target: { kind: 'machines' } },
  { id: 'connectors', label: 'Connectors', target: { kind: 'org-connectors' } },
  { id: 'skills', label: 'Skills', target: { kind: 'org-skills' } },
  { id: 'memory', label: 'Memory', target: { kind: 'org-memory' } },
  { id: 'models', label: 'Gateway', target: { kind: 'org-models' } },
  { id: 'projects', label: 'Projects', target: { kind: 'org-projects' } },
  { id: 'organization', label: 'Organization', target: { kind: 'organization' } },
  { id: 'whats-new', label: "What's new", target: { kind: 'whats-new' } },
  { id: 'about', label: 'About', target: { kind: 'about' } },
];

export const SETTINGS_SECTIONS: readonly ShellSection[] = SHELL_SECTIONS.filter((section) => section.id !== 'chats');

const SECTION_OF: Partial<Record<Kind, ShellSectionId>> = {
  servers: 'agents',
  menu: 'agents',
  machines: 'machines',
  machine: 'machines',
  none: 'chats',
  activity: 'connectors',
  'org-connectors': 'connectors',
  'org-connector': 'connectors',
  'org-connector-new': 'connectors',
  'org-skills': 'skills',
  'org-skill': 'skills',
  'org-skill-revision': 'skills',
  'org-skill-sources': 'skills',
  'org-skill-source-new': 'skills',
  'org-skills-copy': 'skills',
  'org-memory': 'memory',
  'org-memory-store': 'memory',
  'org-memory-note-new': 'memory',
  'org-models': 'models',
  'org-route': 'models',
  'org-usage': 'models',
  'org-model': 'models',
  'org-model-add': 'models',
  'org-model-sign-in': 'models',
  'org-projects': 'projects',
  'org-role': 'organization',
  'org-member': 'organization',
  'org-access': 'organization',
  'app-connect': 'agents',
  'chat-home': 'chats',
  'chat-new': 'chats',
  'org-scheduled': 'chats',
  'org-routine': 'chats',
  'org-routine-new': 'chats',
  chat: 'chats',
  organization: 'organization',
  members: 'organization',
  about: 'about',
  'whats-new': 'whats-new',
  'all-changes': 'whats-new',
};

export type AdminSelection = Extract<Selection, { kind: 'admin' | 'admin-users' | 'admin-organizations' | 'admin-agents' | 'admin-user' | 'admin-organization' }>;

const ADMIN_KINDS = new Set<Kind>(['admin', 'admin-users', 'admin-organizations', 'admin-agents', 'admin-user', 'admin-organization']);

export const isAdminSelection = (s: Selection): s is AdminSelection => ADMIN_KINDS.has(s.kind);

const SECTION_ROOTS = new Set<Kind>(['machines', 'org-connectors', 'org-skills', 'org-memory', 'org-models', 'org-projects', 'organization', 'members', 'whats-new', 'all-changes', 'about']);

const PHONE_PANES = new Set<Kind>(['none', 'chat-home', 'menu']);

const MENU: Selection = { kind: 'menu' };

export type PhoneTab = 'chats' | 'agents' | 'settings' | 'account';

export const PHONE_TAB_ORDER: readonly PhoneTab[] = ['chats', 'agents', 'settings', 'account'];

export const PHONE_TAB_TARGETS: Readonly<Record<PhoneTab, Selection>> = { chats: { kind: 'chat-home' }, agents: { kind: 'servers' }, settings: MENU, account: { kind: 'settings' } };

const PHONE_TABS: Partial<Record<Kind, PhoneTab>> = { none: 'chats', 'chat-home': 'chats', servers: 'agents', menu: 'settings', settings: 'account' };

export function shellSectionOf(selection: Selection): ShellSectionId | null {
  if ('project' in selection) return 'agents';
  return SECTION_OF[selection.kind] ?? null;
}

export type RailTab = 'chats' | 'agents' | 'settings';

export function railTabOf(selection: Selection): RailTab {
  const section = shellSectionOf(selection);
  return section === 'chats' || section === 'agents' ? section : 'settings';
}

export const isPhonePane = (selection: Selection): boolean => PHONE_PANES.has(selection.kind);

export const phoneTabOf = (selection: Selection): PhoneTab | null => PHONE_TABS[selection.kind] ?? null;

const BACK_TO: Partial<Record<Kind, Selection>> = {
  'org-route': { kind: 'org-models' },
  'org-usage': { kind: 'org-models' },
  'org-model': { kind: 'org-models' },
  'org-model-add': { kind: 'org-models' },
  'org-skill': { kind: 'org-skills' },
  'org-skill-sources': { kind: 'org-skills' },
  machine: { kind: 'machines' },
  'chat-new': { kind: 'chat-home' },
  'org-scheduled': { kind: 'chat-home' },
  'org-routine': { kind: 'org-scheduled' },
  'org-routine-new': { kind: 'org-scheduled' },
  access: { kind: 'settings' },
};

const OWN_BACK = new Set<Kind>(['org-skill-revision', 'org-memory-store', 'org-memory-note-new', 'chat']);

const drawsOwnBack = (selection: Selection): boolean => phoneTabOf(selection) !== null || isAdminSelection(selection) || OWN_BACK.has(selection.kind);

export function phoneBackOf(selection: Selection): Selection | null {
  if (drawsOwnBack(selection)) return null;
  if (SECTION_ROOTS.has(selection.kind)) return { ...MENU };
  if ('project' in selection) return { kind: 'servers' };
  if (selection.kind === 'org-connector') return selection.agent === undefined ? { kind: 'org-connectors' } : null;
  if (selection.kind === 'org-model-sign-in') return { kind: 'org-model', id: selection.id };
  if (selection.kind === 'activity') return selection.agent === undefined ? { kind: 'org-connectors' } : { kind: 'home', project: selection.agent };
  const back = BACK_TO[selection.kind];
  return back === undefined ? { kind: 'organization' } : { ...back };
}

export function phoneBackLabel(back: Selection, servers: readonly Server[] | undefined): string {
  if (back.kind === 'menu') return 'Settings';
  if (back.kind === 'settings') return 'Account';
  const section = SHELL_SECTIONS.find((s) => s.target.kind === back.kind);
  if (section !== undefined) return section.label;
  const server = 'project' in back ? servers?.find((s) => s.id === back.project) : undefined;
  return server === undefined ? 'Back' : serverLabel(server);
}
