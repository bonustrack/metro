import type { GroupOp, Station, StationTool, ToolGroup } from '@metro-labs/core/stations/types';
import { APPROVAL_PROPERTY } from '@metro-labs/http/approval-rules';
import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_FILE_TOOL, SKILL_TOOL } from '@metro-labs/core/skill-use';
import { TOOL_CALL, TOOL_SEARCH } from '@metro-labs/http/mcp-server-protocol';
import { skillTools } from '@metro-labs/http/mcp-server-tools';
import { connectorTools, forwardedGroup, forwardedTool, reserveToolNames, SERVER_TOOLS } from '../mcp-server/connector-tools.js';
import { STATIONS } from '../stations/registry.js';
import { COMMON_TOOLS, LIST_ACCOUNTS_TOOL, VIDEO_TOOL } from './tool-schemas.js';
import { SET_PROFILE_TOOL } from './profile-tool.js';
import { GET_PROFILE_TOOL } from './profile-lookup.js';
import { LIST_CHANNELS_TOOL } from './channel-tool.js';
import type { ToolDef } from './tool-def.js';
import { OLD_MEMORY_TOOLS } from './forward-tools.js';
import { CODEX_DEFS, COMPUTER_DEFS, COMPUTER_TOOLS, computerDefs } from '../computer/tools.js';
import type { ComputerMode } from '../computer/session.js';
import { CHAT_TOOL_DEFS, CHAT_TOOLS, PRIVATE_CHAT_TOOLS } from './chat-tools.js';
import { BROWSER_DEF } from './browser-tool.js';
import { SESSION_TOOL_DEFS, SESSION_TOOLS } from './session-tools.js';
import { WORKER_TOOL_DEFS, WORKER_TOOLS } from './worker-tools.js';

const defOf = (tool: StationTool): ToolDef => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
  ...(tool.group === undefined ? {} : { group: tool.group }),
  ...(tool.destructive === true ? { destructive: true } : {}),
});

const LOCAL_DEFS: ToolDef[] = [
  VIDEO_TOOL,
  ...COMMON_TOOLS,
  ...STATIONS.flatMap((s) => s.tools.map(defOf)),
  LIST_ACCOUNTS_TOOL,
  LIST_CHANNELS_TOOL,
  SET_PROFILE_TOOL,
  GET_PROFILE_TOOL,
];

reserveToolNames([...LOCAL_DEFS.map((def) => def.name), ...COMPUTER_TOOLS, ...CHAT_TOOLS, BROWSER_DEF.name, ...SESSION_TOOLS, ...WORKER_TOOLS, ...OLD_MEMORY_TOOLS]);

export const UNGATED: ReadonlySet<string> = new Set<string>(['list_accounts', 'create_upload', ...SERVER_TOOLS, ...COMPUTER_TOOLS, ...CHAT_TOOLS, BROWSER_DEF.name, ...SESSION_TOOLS, ...WORKER_TOOLS]);

export const ungated = (name: string): boolean => UNGATED.has(name) || forwardedTool(name) !== undefined;

function withApproval(def: ToolDef): Record<string, unknown> {
  if (UNGATED.has(def.name)) return def.inputSchema;
  const properties = isRecord(def.inputSchema.properties) ? def.inputSchema.properties : {};
  return { ...def.inputSchema, properties: { ...properties, approval: APPROVAL_PROPERTY } };
}

const SERVER_GROUPS: Record<string, Pick<ToolDef, 'group' | 'destructive'>> = {
  [TOOL_SEARCH]: { group: 'read' },
  [TOOL_CALL]: { group: 'write', destructive: true },
  [SKILL_TOOL]: { group: 'read' },
  [SKILL_FILE_TOOL]: { group: 'read' },
};

export const TOOL_DEFS: ToolDef[] = [
  ...LOCAL_DEFS,
  ...COMPUTER_DEFS,
  ...CODEX_DEFS,
  ...CHAT_TOOL_DEFS,
  BROWSER_DEF,
  ...SESSION_TOOL_DEFS,
  ...WORKER_TOOL_DEFS,
  ...[...connectorTools(), ...skillTools([])].map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, ...SERVER_GROUPS[tool.name] })),
];

const BY_NAME = new Map(TOOL_DEFS.map((d) => [d.name, d] as const));

export const declaredGroup = (name: string): ToolGroup | undefined => BY_NAME.get(name)?.group ?? forwardedGroup(name)?.group;

export const toolGroupOf = (name: string): ToolGroup => declaredGroup(name) ?? 'write';

export interface PublishedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

const ALWAYS_LOADED = new Set(['react', 'typing', 'send', 'reply']);
const BOX_LOADED: ReadonlySet<string> = new Set([TOOL_SEARCH, TOOL_CALL]);
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true };

const annotationsOf = (def: ToolDef): Record<string, unknown> =>
  toolGroupOf(def.name) === 'read'
    ? { readOnlyHint: true }
    : { readOnlyHint: false, destructiveHint: def.destructive === true };

const published = (def: ToolDef, loaded: boolean): PublishedTool => ({
  name: def.name,
  description: def.description,
  inputSchema: withApproval(def),
  annotations: annotationsOf(def),
  ...(loaded ? { _meta: ALWAYS_LOAD } : {}),
});

export const listedTools = (chat = false, computer?: ComputerMode, chatTools = false, ephemeral = false, sessions = false): PublishedTool[] => [
  ...LOCAL_DEFS.filter((def) => (chat && !ephemeral) || def !== VIDEO_TOOL).map((def) => published(def, !chat && ALWAYS_LOADED.has(def.name))),
  ...(computer === undefined ? [] : computerDefs(computer).map((def) => published(def, true))),
  ...(chatTools ? CHAT_TOOL_DEFS.filter((def) => !ephemeral || PRIVATE_CHAT_TOOLS.has(def.name)).map((def) => published(def, true)) : []),
  ...(sessions && !ephemeral ? [BROWSER_DEF, ...SESSION_TOOL_DEFS, ...WORKER_TOOL_DEFS].map((def) => published(def, true)) : []),
  ...connectorTools().map((tool) => (BOX_LOADED.has(tool.name) ? { ...tool, _meta: ALWAYS_LOAD } : tool)),
];

const STATION_OF_TOOL = new Map(STATIONS.flatMap((s) => s.tools.map((t) => [t.name, s.name] as const)));

export function stationForTool(name: string, args: Record<string, unknown>): string | undefined {
  if (name === 'create_group' || name === 'set_profile')
    return typeof args.station === 'string' && args.station !== '' ? args.station : undefined;
  return STATION_OF_TOOL.get(name);
}

const GROUP_OP_TOOLS: Record<GroupOp, string> = {
  create_group: 'create_group',
  add_members: 'add_members',
  remove_members: 'remove_members',
  invite_link: 'export_invite',
};

export interface GroupedTool {
  name: string;
  group: ToolGroup;
}

export const stationToolGroups = (): Record<string, GroupedTool[]> =>
  Object.fromEntries(STATIONS.filter((s) => s.hasAccounts).map((s) => [s.name, channelToolsOf(s)]));

export function channelToolsOf(station: Station): GroupedTool[] {
  const names: string[] = [...station.messageVerbs];
  if (station.hasTrain && station.hasAccounts) names.push('list_members');
  if (station.hasTrain && station.discoversChannels === true) names.push('list_channels');
  names.push(...Array.from(station.groupOps ?? [], (op) => GROUP_OP_TOOLS[op]));
  if ((station.profileFields?.size ?? 0) > 0) names.push('set_profile');
  if (station.readsProfiles === true) names.push('get_profile');
  names.push(...station.tools.map((t) => t.name));
  return names.map((name) => ({ name, group: toolGroupOf(name) }));
}
