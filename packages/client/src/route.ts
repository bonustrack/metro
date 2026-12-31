import { type ConnectorTab, type Selection } from './selection.js';
import { storedServerId } from './auth/daemon.js';
import { RESERVED_SEGMENTS } from './auth/org-segment.js';
import { noteRoutedOrganization, organizationSegment, splitOrganization } from './auth/org-route.js';
import { agentSegment } from './auth/agent-route.js';
import { machinePath, machineSelection, pathSegmentsOf } from './machine-route.js';
import { peoplePath, peopleSelection } from './people-route.js';
import { routinePath, routineSelection } from './routine-route.js';

const HOST = '[A-Za-z0-9][A-Za-z0-9._-]*(?::[0-9]{1,5})?';
const ID = '[A-Za-z0-9_-]{11}';
const ACCOUNT = '[A-Za-z0-9_-]{1,64}';
const CLAUDE = '[A-Za-z0-9._-]+';
const SKILL = '[A-Za-z0-9._:%-]+';
const RULE = '(?:read|write|delete|exceptions(?:/[A-Za-z0-9._~!*\'()%:-]{1,192})?)';
const APPROVAL = '[a-km-z]{5}';
const APPROVAL_ID = new RegExp(`^${APPROVAL}$`);

export const isApprovalId = (id: string): boolean => APPROVAL_ID.test(id);

const ROOT_PATH = /^#?\/?$/;
const SERVERS_PATH = /^#?\/agents$/;
const SETTINGS_PATH = /^#?\/settings$/;
const ADMIN_PATH = /^#?\/admin$/;
const ADMIN_USERS_PATH = /^#?\/admin\/users$/;
const ADMIN_ORGANIZATIONS_PATH = /^#?\/admin\/organizations$/;
const ADMIN_AGENTS_PATH = /^#?\/admin\/agents$/;
const ADMIN_USER_PATH = /^#?\/admin\/users\/([A-Za-z0-9_]{1,64})$/;
const ADMIN_ORGANIZATION_PATH = /^#?\/admin\/organizations\/([A-Za-z0-9_]{1,64})$/;
const LAUNCH_PATH = /^#?\/launch$/;
const ACTIVITY_PATH = /^#?\/activity$/;
const ACTIVITY_AGENT_PATH = new RegExp(`^#?/activity/(${ID})$`);
const ORG_MODELS_PATH = /^#?\/organization\/models$/;
const ORG_CONNECTOR_NEW_PATH = /^#?\/organization\/connectors\/new$/;
const ORG_CONNECTOR_PATH = new RegExp(`^#?/organization/connectors/(${ID})(?:/(settings)|/(agents)(?:/(${ID}))?)?$`);
const ORG_ROUTE_PATH = /^#?\/organization\/models\/default$/;
const ORG_USAGE_PATH = /^#?\/organization\/models\/usage$/;
const ORG_MODEL_PATH = new RegExp(`^#?/organization/models/(${ID})$`);
const HOME_PATH = new RegExp(`^#?/(${HOST})/?$`);
const APPROVAL_PATH = new RegExp(`^#?/(${HOST})/approvals/(${APPROVAL})$`);
const SERVER_PATH = new RegExp(`^#?/(${HOST})/server$`);
const RUN_PATH = new RegExp(`^#?/(${HOST})/run(?:/(session|about|worker|helper|event)(?:/([A-Za-z0-9_-]{1,64}))?)?$`);
const AGENT_SETTINGS_PATH = new RegExp(`^#?/(${HOST})/settings$`);
const TERMINAL_PATH = new RegExp(`^#?/(${HOST})/terminal$`);
const MODEL_PATH = new RegExp(`^#?/(${HOST})/model$`);
const CLAUDE_PATH = new RegExp(`^#?/(${HOST})/(?:harness|claude)$`);
const SKILLS_PATH = new RegExp(`^#?/(${HOST})/skills$`);
const SECRETS_PATH = new RegExp(`^#?/(${HOST})/secrets(?:/recent)?$`);
const VOICE_PATH = new RegExp(`^#?/(${HOST})/voice$`);
const SCHEDULED_PATH = new RegExp(`^#?/(${HOST})/scheduled$`);
const SCHEDULED_JOB_PATH = new RegExp(`^#?/(${HOST})/scheduled/([^/]+)$`);
const SKILL_PATH = new RegExp(`^#?/(${HOST})/skill/(${SKILL})$`);
const CHATS_PATH = new RegExp(`^#?/(${HOST})/(?:chats|channels)$`);
const STATION_PATH = new RegExp(`^#?/(${HOST})/channel/(${ACCOUNT})(?:/(${RULE}))?$`);
const TOOLS_PATH = new RegExp(`^#?/(${HOST})/(?:tools|connectors)$`);
const CONNECTOR_PATH = new RegExp(`^#?/(${HOST})/connector/(${ID})$`);
const SESSIONS_PATH = new RegExp(`^#?/(${HOST})/sessions(?:/(${CLAUDE})(?:/([A-Za-z0-9-]+))?)?$`);
const MEMORY_PATH = new RegExp(`^#?/(${HOST})/memory(?:/(${CLAUDE})(?:/((?:${CLAUDE}/)*${CLAUDE}))?)?$`);
const FILES_PATH = new RegExp(`^#?/(${HOST})/files(?:/(.*))?$`);
const ADD_CHAT_PATH = new RegExp(`^#?/(${HOST})/chats/add(?:/([a-z][a-z0-9-]{0,31}))?$`);
const BACKUP_PATH = new RegExp(`^#?/(${HOST})/backup$`);
const PROFILE_PATH = new RegExp(`^#?/(${HOST})/profile$`);
const LAUNCH_LOG_PATH = new RegExp(`^#?/(${HOST})/launch-log$`);
const SKILLS_GITHUB_PATH = new RegExp(`^#?/(${HOST})/skills/github$`);
const ACCESS_KEYS_PATH = new RegExp(`^#?/(${HOST})/keys$`);
const AGENT_ACTIVITY_PATH = new RegExp(`^#?/(${HOST})/activity$`);
const ORG_MODEL_ADD_PATH = /^#?\/organization\/models\/add(?:\/([a-z]{1,32}))?$/;
const ORG_MODEL_SIGN_IN_PATH = new RegExp(`^#?/organization/models/(${ID})/sign-in$`);
const ORG_SKILLS_PATH = /^#?\/skills$/;
const ORG_SKILL_SOURCES_PATH = /^#?\/skills\/sources$/;
const ORG_SKILL_SOURCE_NEW_PATH = /^#?\/skills\/sources\/new$/;
const ORG_SKILLS_COPY_PATH = /^#?\/skills\/copy$/;
const ORG_MEMORY_PATH = /^#?\/memory$/;
const ORG_MEMORY_STORE_PATH = new RegExp(`^#?/memory/(?:collections|shared)/(${ID})(?:/(new)|/notes(?:/((?:${CLAUDE}/)*${CLAUDE}))?)?$`);
const ORG_SKILL_PATH = new RegExp(`^#?/skills/(${ID})(?:/revisions/([1-9][0-9]{0,8}))?$`);
const APP_CONNECT_PATH = new RegExp(`^#?/connect/(${ID})$`);
const ACCESS_PATH = new RegExp(`^#?/access(?:/approvals/(${APPROVAL}))?$`);
const CHAT_HOME_PATH = /^#?\/chat$/;
const CHAT_NEW_PATH = new RegExp(`^#?/chat/new(?:/(${ID}))?$`);
const WORKER = '[A-Za-z0-9_.:-]{1,128}';
const CHAT_PATH = new RegExp(`^#?/chat/(${ID})(?:/worker/(${WORKER}(?:/${WORKER}){0,3})|/message/(${ID}))?$`);
const chatPart = ({ worker, message }: { worker?: string; message?: string }): string => (worker !== undefined ? `/worker/${worker}` : message === undefined ? '' : `/message/${message}`);

const EXACT: [RegExp, Selection][] = [
  [ROOT_PATH, { kind: 'chat-home' }],
  [SERVERS_PATH, { kind: 'servers' }],
  [SETTINGS_PATH, { kind: 'settings' }],
  [/^#?\/terms-of-use\/?$/, { kind: 'terms-of-use' }],
  [/^#?\/privacy-policy\/?$/, { kind: 'privacy-policy' }],
  [/^#?\/delete-account\/?$/, { kind: 'delete-account' }],
  [ADMIN_PATH, { kind: 'admin' }],
  [ADMIN_USERS_PATH, { kind: 'admin-users' }],
  [ADMIN_ORGANIZATIONS_PATH, { kind: 'admin-organizations' }],
  [ADMIN_AGENTS_PATH, { kind: 'admin-agents' }],
  [LAUNCH_PATH, { kind: 'launch' }],
  [ACTIVITY_PATH, { kind: 'activity' }],
  [/^#?\/members$/, { kind: 'members' }],
  [/^#?\/organization$/, { kind: 'organization' }],
  [/^#?\/organization\/menu$/, { kind: 'menu' }],
  [/^#?\/organization\/about$/, { kind: 'about' }],
  [/^#?\/organization\/whats-new$/, { kind: 'whats-new' }],
  [/^#?\/organization\/whats-new\/all$/, { kind: 'all-changes' }],
  [/^#?\/organization\/connectors$/, { kind: 'org-connectors' }],
  [ORG_CONNECTOR_NEW_PATH, { kind: 'org-connector-new' }],
  [ORG_SKILLS_PATH, { kind: 'org-skills' }],
  [ORG_SKILL_SOURCES_PATH, { kind: 'org-skill-sources' }],
  [ORG_SKILL_SOURCE_NEW_PATH, { kind: 'org-skill-source-new' }],
  [ORG_SKILLS_COPY_PATH, { kind: 'org-skills-copy' }],
  [ORG_MEMORY_PATH, { kind: 'org-memory' }],
  [CHAT_HOME_PATH, { kind: 'chat-home' }],
  [/^#?\/scheduled$/, { kind: 'org-scheduled' }],
];

function adminSelection(path: string): Selection | null {
  const user = ADMIN_USER_PATH.exec(path)?.[1];
  if (user !== undefined) return { kind: 'admin-user', id: user };
  const organization = ADMIN_ORGANIZATION_PATH.exec(path)?.[1];
  return organization === undefined ? null : { kind: 'admin-organization', id: organization };
}

function exactSelection(hash: string): Selection | null {
  const exact = EXACT.find(([re]) => re.test(hash))?.[1];
  if (exact !== undefined) return { ...exact };
  const path = hash.split('?')[0] ?? '';
  return adminSelection(path) ?? activitySelection(path) ?? ownSelection(path) ?? chatSelection(path) ?? sectionSelection(path) ?? organizationSelection(path);
}

const sectionSelection = (path: string): Selection | null => skillSelection(path) ?? memoryStoreSelection(path) ?? machineSelection(path) ?? routineSelection(path);

function skillSelection(path: string): Selection | null {
  const [, id, revision] = ORG_SKILL_PATH.exec(path) ?? [];
  if (id === undefined) return null;
  return revision === undefined ? { kind: 'org-skill', id } : { kind: 'org-skill-revision', id, revision: Number(revision) };
}

function memoryStoreSelection(path: string): Selection | null {
  const [, id, fresh, file] = ORG_MEMORY_STORE_PATH.exec(path) ?? [];
  if (id === undefined) return null;
  return fresh === undefined ? { kind: 'org-memory-store', id, file: file ?? null } : { kind: 'org-memory-note-new', id };
}

function chatSelection(path: string): Selection | null {
  const fresh = CHAT_NEW_PATH.exec(path);
  if (fresh !== null) return fresh[1] === undefined ? { kind: 'chat-new' } : { kind: 'chat-new', agent: fresh[1] };
  const [, id, worker, message] = CHAT_PATH.exec(path) ?? [];
  return id === undefined ? null : { kind: 'chat', id, ...(worker === undefined ? {} : { worker }), ...(message === undefined ? {} : { message }) };
}

function ownSelection(path: string): Selection | null {
  const grant = APP_CONNECT_PATH.exec(path)?.[1];
  if (grant !== undefined) return { kind: 'app-connect', grant };
  const access = ACCESS_PATH.exec(path);
  if (access === null) return null;
  return access[1] === undefined ? { kind: 'access' } : { kind: 'access-approval', id: access[1] };
}

function activitySelection(path: string): Selection | null {
  const agent = ACTIVITY_AGENT_PATH.exec(path)?.[1];
  return agent === undefined ? null : { kind: 'activity', agent };
}

function organizationSelection(path: string): Selection | null {
  if (ORG_MODELS_PATH.test(path)) return { kind: 'org-models' };
  if (ORG_ROUTE_PATH.test(path)) return { kind: 'org-route' };
  if (ORG_USAGE_PATH.test(path)) return { kind: 'org-usage' };
  return peopleSelection(path) ?? orgModelSelection(path) ?? orgConnectorSelection(path);
}

function orgConnectorSelection(path: string): Selection | null {
  const found = ORG_CONNECTOR_PATH.exec(path);
  const id = found?.[1];
  if (found === null || id === undefined) return null;
  const tab: ConnectorTab | undefined = found[2] === 'settings' ? 'settings' : found[3] === 'agents' ? 'agents' : undefined;
  const agent = found[4];
  return { kind: 'org-connector', id, ...(tab === undefined ? {} : { tab }), ...(agent === undefined ? {} : { agent }) };
}

function orgConnectorHash(selection: { id: string; tab?: ConnectorTab; agent?: string }): string {
  if (selection.agent !== undefined) return `organization/connectors/${selection.id}/agents/${selection.agent}`;
  return `organization/connectors/${selection.id}${selection.tab === undefined ? '' : `/${selection.tab}`}`;
}

function orgModelSelection(path: string): Selection | null {
  const orgModel = ORG_MODEL_PATH.exec(path)?.[1];
  if (orgModel !== undefined) return { kind: 'org-model', id: orgModel };
  const added = ORG_MODEL_ADD_PATH.exec(path);
  if (added !== null) return added[1] === undefined ? { kind: 'org-model-add' } : { kind: 'org-model-add', provider: added[1] };
  const signIn = ORG_MODEL_SIGN_IN_PATH.exec(path)?.[1];
  return signIn === undefined ? null : { kind: 'org-model-sign-in', id: signIn };
}

const SCOPED: [RegExp, (project: string, a: string, b: string) => Selection][] = [
  [HOME_PATH, (project) => ({ kind: 'home', project })],
  [APPROVAL_PATH, (project, id) => ({ kind: 'approval', project, id })],
  [SERVER_PATH, (project) => ({ kind: 'machine', id: project })],
  [RUN_PATH, (project, view, id) => runSelection(project, view, id)],
  [AGENT_SETTINGS_PATH, (project) => ({ kind: 'agent-settings', project })],
  [TERMINAL_PATH, (project) => ({ kind: 'terminal', project })],
  [MODEL_PATH, (project) => ({ kind: 'model', project })],
  [CLAUDE_PATH, (project) => ({ kind: 'claude', project })],
  [SKILLS_PATH, (project) => ({ kind: 'skills', project })],
  [SCHEDULED_PATH, (project) => ({ kind: 'scheduled', project })],
  [SECRETS_PATH, (project) => ({ kind: 'agent-settings', project })],
  [VOICE_PATH, (project) => ({ kind: 'chats', project })],
  [SCHEDULED_JOB_PATH, (project, id) => ({ kind: 'scheduled-job', project, id: decodeURIComponent(id) })],
  [SKILL_PATH, (project) => ({ kind: 'skills', project })],
  [CHATS_PATH, (project) => ({ kind: 'chats', project })],
  [STATION_PATH, (project, accountId, rule) => ({ kind: 'station', project, accountId, ...(rule === '' ? {} : { rule: ruleOf(rule) }) })],
  [TOOLS_PATH, (project) => ({ kind: 'tools', project })],
  [CONNECTOR_PATH, (project, connector) => ({ kind: 'tools', project, connector })],
  [SESSIONS_PATH, (project, cp, id) => ({ kind: 'sessions', project, claudeProject: cp === '' ? null : cp, id: id === '' ? null : id })],
  [FILES_PATH, (project, path) => ({ kind: 'machine', id: project, tab: 'files', path: pathSegmentsOf(path) })],
  [MEMORY_PATH, (project, cp, file) => ({ kind: 'memory', project, claudeProject: cp === '' ? null : cp, file: file === '' ? null : file })],
  [ADD_CHAT_PATH, (project, station) => (station === '' ? { kind: 'add-chat', project } : { kind: 'add-chat', project, station })],
  [new RegExp(`^#?/(${HOST})/access$`), (project) => ({ kind: 'agent-access', project })],
  [BACKUP_PATH, (project) => ({ kind: 'backup', project })],
  [PROFILE_PATH, (project) => ({ kind: 'agent-profile', project })],
  [LAUNCH_LOG_PATH, (project) => ({ kind: 'machine', id: project })],
  [SKILLS_GITHUB_PATH, (project) => ({ kind: 'skills', project })],
  [ACCESS_KEYS_PATH, (project) => ({ kind: 'access-keys', project })],
  [AGENT_ACTIVITY_PATH, (project) => ({ kind: 'agent-activity', project })],
];

function runSelection(project: string, view: string, id: string): Selection {
  if (view === 'session' || view === 'about') return id === '' ? { kind: 'run', project, view } : { kind: 'run', project };
  if (view === 'helper' && id !== '') return { kind: 'run', project, view: 'worker', id };
  if ((view === 'worker' || view === 'event') && id !== '') return { kind: 'run', project, view, id };
  return { kind: 'run', project };
}

function runSuffix(s: Selection): string {
  if (s.kind !== 'run' || s.view === undefined) return '/run';
  if (s.view === 'session' || s.view === 'about') return `/run/${s.view}`;
  return s.id === undefined || s.id === '' ? '/run' : `/run/${s.view}/${s.id}`;
}

const EXCEPTION = 'exceptions/';

function ruleOf(raw: string): string {
  if (!raw.startsWith(EXCEPTION)) return raw;
  try {
    return `${EXCEPTION}${decodeURIComponent(raw.slice(EXCEPTION.length))}`;
  } catch {
    return raw;
  }
}

const ruleSegment = (rule: string): string => (rule.startsWith(EXCEPTION) ? `${EXCEPTION}${encodeURIComponent(rule.slice(EXCEPTION.length))}` : rule);

const GLOBAL: Partial<Record<Selection['kind'], string>> = {
  settings: '#/settings',
  'terms-of-use': '#/terms-of-use',
  'privacy-policy': '#/privacy-policy',
  'delete-account': '#/delete-account',
  admin: '#/admin',
  'admin-users': '#/admin/users',
  'admin-organizations': '#/admin/organizations',
  'admin-agents': '#/admin/agents',
};

const ORGANIZATION_PAGES: Partial<Record<Selection['kind'], string>> = {
  servers: 'agents',
  none: '',
  launch: 'launch',
  members: 'members',
  organization: 'organization',
  menu: 'organization/menu',
  about: 'organization/about',
  'whats-new': 'organization/whats-new',
  'all-changes': 'organization/whats-new/all',
  'org-connectors': 'organization/connectors',
  'org-connector-new': 'organization/connectors/new',
  'org-models': 'organization/models',
  'org-route': 'organization/models/default',
  'org-usage': 'organization/models/usage',
  'org-skills': 'skills',
  'org-skill-sources': 'skills/sources',
  'org-skill-source-new': 'skills/sources/new',
  'org-skills-copy': 'skills/copy',
  'org-memory': 'memory',
  access: 'access',
  'chat-home': '',
  'org-scheduled': 'scheduled',
};

function adminHash(selection: Selection): string | undefined {
  if (selection.kind === 'shared-chat') return sharedChatHash(selection.id);
  if (selection.kind === 'admin-user') return `#/admin/users/${selection.id}`;
  return selection.kind === 'admin-organization' ? `#/admin/organizations/${selection.id}` : undefined;
}

function organizationPrefix(): string {
  const organization = organizationSegment();
  return organization === null ? '#/' : `#/${organization}/`;
}

const home = (prefix: string): string => (prefix === '#/' ? '#/' : prefix.slice(0, -1));

const SHARED_CHAT_PATH = new RegExp(`^#?/c/(${ID})(?:\\?.*)?$`);

export const sharedChatHash = (id: string): string => `#/c/${id}`;

export function routeSelection(fullHash: string): Selection {
  const shared = SHARED_CHAT_PATH.exec(fullHash)?.[1];
  if (shared !== undefined) return { kind: 'shared-chat', id: shared };
  const { organization, rest } = splitOrganization(fullHash);
  noteRoutedOrganization(organization);
  return plainSelection(rest);
}

const BARE_CONNECTOR = new RegExp(`^#?\\/(connectors|connector\\/${ID})$`);

function withStoredAgent(hash: string): string {
  const found = BARE_CONNECTOR.exec(hash);
  const agent = storedServerId();
  return found === null || agent === null ? hash : `#/${agent}/${found[1] ?? ''}`;
}

function plainSelection(bare: string): Selection {
  const hash = withStoredAgent(bare);
  const exact = exactSelection(hash);
  if (exact !== null) return exact;
  for (const [pattern, make] of SCOPED) {
    const found = pattern.exec(hash);
    if (found && !RESERVED_SEGMENTS.has(found[1] ?? '')) return make(found[1] ?? '', found[2] ?? '', found[3] ?? '');
  }
  return { kind: 'none' };
}

const SUFFIX: Record<string, (s: Selection) => string> = {
  home: () => '',
  approval: (s) => (s.kind === 'approval' ? `/approvals/${s.id}` : ''),
  run: runSuffix,
  'agent-settings': () => '/settings',
  'agent-access': () => '/access',
  terminal: () => '/terminal',
  model: () => '/model',
  claude: () => '/harness',
  skills: () => '/skills',
  scheduled: () => '/scheduled',
  'scheduled-job': (s) => `/scheduled/${s.kind === 'scheduled-job' ? encodeURIComponent(s.id) : ''}`,
  chats: () => '/chats',
  station: (s) => (s.kind === 'station' ? `/channel/${s.accountId}${s.rule === undefined ? '' : `/${ruleSegment(s.rule)}`}` : ''),
  tools: (s) => (s.kind === 'tools' && s.connector !== undefined ? `/connector/${s.connector}` : '/tools'),
  sessions: (s) =>
    s.kind === 'sessions'
      ? `/sessions${s.claudeProject === null ? '' : `/${s.claudeProject}`}${s.id === null ? '' : `/${s.id}`}`
      : '',
  memory: (s) =>
    s.kind === 'memory'
      ? `/memory${s.claudeProject === null ? '' : `/${s.claudeProject}`}${s.file === null ? '' : `/${s.file}`}`
      : '',
  'add-chat': (s) => (s.kind === 'add-chat' && s.station !== undefined ? `/chats/add/${s.station}` : '/chats/add'),
  backup: () => '/backup',
  'agent-profile': () => '/profile',
  'access-keys': () => '/keys',
  'agent-activity': () => '/activity',
};

function chatPath(selection: Selection): string | null {
  if (selection.kind === 'chat') return `chat/${selection.id}${chatPart(selection)}`;
  if (selection.kind !== 'chat-new') return null;
  return selection.agent === undefined ? 'chat/new' : `chat/new/${selection.agent}`;
}

function skillPath(selection: Selection): string | null {
  if (selection.kind === 'org-skill') return `skills/${selection.id}`;
  return selection.kind === 'org-skill-revision' ? `skills/${selection.id}/revisions/${String(selection.revision)}` : null;
}

function memoryStorePath(selection: Selection): string | null {
  if (selection.kind === 'org-memory-note-new') return `memory/collections/${selection.id}/new`;
  if (selection.kind !== 'org-memory-store') return null;
  return `memory/collections/${selection.id}${selection.file === null ? '' : `/notes/${selection.file}`}`;
}

const sectionItemPath = (selection: Selection): string | null => skillPath(selection) ?? memoryStorePath(selection) ?? machinePath(selection) ?? peoplePath(selection) ?? routinePath(selection) ?? (selection.kind === 'access-approval' ? `access/approvals/${selection.id}` : null);

function orgItemPath(selection: Selection): string | null {
  if (selection.kind === 'activity') return selection.agent === undefined ? 'activity' : `activity/${selection.agent}`;
  if (selection.kind === 'app-connect') return `connect/${selection.grant}`;
  if (selection.kind === 'org-connector') return orgConnectorHash(selection);
  if (selection.kind === 'org-model') return `organization/models/${selection.id}`;
  if (selection.kind === 'org-model-add') return `organization/models/add${selection.provider === undefined ? '' : `/${selection.provider}`}`;
  return selection.kind === 'org-model-sign-in' ? `organization/models/${selection.id}/sign-in` : null;
}

export function routeHash(selection: Selection): string {
  const global = GLOBAL[selection.kind] ?? adminHash(selection);
  if (global !== undefined) return global;
  const prefix = organizationPrefix();
  const page = ORGANIZATION_PAGES[selection.kind];
  if (page !== undefined) return page === '' ? home(prefix) : `${prefix}${page}`;
  const org = orgItemPath(selection) ?? chatPath(selection) ?? sectionItemPath(selection);
  if (org !== null) return `${prefix}${org}`;
  const suffix = SUFFIX[selection.kind];
  if (suffix === undefined || !('project' in selection)) return home(prefix);
  return `${prefix}${agentSegment(selection.project)}${suffix(selection)}`;
}
