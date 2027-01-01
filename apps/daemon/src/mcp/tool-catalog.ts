import type { ToolGroup } from '@metro-labs/core/tool';
import { SKILL_FILE_TOOL, SKILL_TOOL } from '@metro-labs/core/skill-use';
import { TOOL_CALL, TOOL_SEARCH } from '@metro-labs/http/mcp-server-protocol';
import { skillTools } from '@metro-labs/http/mcp-server-tools';
import { connectorTools, forwardedGroup, reserveToolNames } from '../mcp-server/connector-tools.js';
import { VIDEO_TOOL } from './video-schema.js';
import type { ToolDef } from './tool-def.js';
import { OLD_MEMORY_TOOLS } from './forward-tools.js';
import { CODEX_DEFS, COMPUTER_DEFS, COMPUTER_TOOLS, computerDefs } from '../computer/tools.js';
import type { ComputerMode } from '../computer/session.js';
import { CHAT_TOOL_DEFS, CHAT_TOOLS, PRIVATE_CHAT_TOOLS } from './chat-tools.js';
import { BROWSER_DEF } from './browser-tool.js';
import { NOTES_DEF } from './notes-tool.js';
import { PHONE_BROWSER_DEF } from './phone-browser-tool.js';
import { SESSION_TOOL_DEFS, SESSION_TOOLS } from './session-tools.js';
import { WORKER_TOOL_DEFS, WORKER_TOOLS } from './worker-tools.js';

reserveToolNames([VIDEO_TOOL.name, ...COMPUTER_TOOLS, ...CHAT_TOOLS, BROWSER_DEF.name, PHONE_BROWSER_DEF.name, NOTES_DEF.name, ...SESSION_TOOLS, ...WORKER_TOOLS, ...OLD_MEMORY_TOOLS]);

const SERVER_GROUPS: Record<string, Pick<ToolDef, 'group' | 'destructive'>> = {
  [TOOL_SEARCH]: { group: 'read' },
  [TOOL_CALL]: { group: 'write', destructive: true },
  [SKILL_TOOL]: { group: 'read' },
  [SKILL_FILE_TOOL]: { group: 'read' },
};

export const TOOL_DEFS: ToolDef[] = [
  VIDEO_TOOL,
  ...COMPUTER_DEFS,
  ...CODEX_DEFS,
  ...CHAT_TOOL_DEFS,
  BROWSER_DEF,
  PHONE_BROWSER_DEF,
  NOTES_DEF,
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

const BOX_LOADED: ReadonlySet<string> = new Set([TOOL_SEARCH, TOOL_CALL]);
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true };

const annotationsOf = (def: ToolDef): Record<string, unknown> =>
  toolGroupOf(def.name) === 'read'
    ? { readOnlyHint: true }
    : { readOnlyHint: false, destructiveHint: def.destructive === true };

const published = (def: ToolDef, loaded: boolean): PublishedTool => ({
  name: def.name,
  description: def.description,
  inputSchema: def.inputSchema,
  annotations: annotationsOf(def),
  ...(loaded ? { _meta: ALWAYS_LOAD } : {}),
});

const chatToolDefs = (shown: boolean, ephemeral: boolean): ToolDef[] => (shown ? CHAT_TOOL_DEFS : []).filter((def) => !ephemeral || PRIVATE_CHAT_TOOLS.has(def.name));

const sessionToolDefs = (sessions: boolean, notes: boolean): ToolDef[] => [...(sessions ? [BROWSER_DEF, PHONE_BROWSER_DEF, ...SESSION_TOOL_DEFS, ...WORKER_TOOL_DEFS] : []), ...(notes ? [NOTES_DEF] : [])];

export const listedTools = (chat = false, computer?: ComputerMode, chatTools = false, ephemeral = false, sessions = false, notes = false): PublishedTool[] => [
  ...(chat && !ephemeral ? [published(VIDEO_TOOL, false)] : []),
  ...(computer === undefined ? [] : computerDefs(computer).map((def) => published(def, true))),
  ...chatToolDefs(chatTools, ephemeral).map((def) => published(def, true)),
  ...(ephemeral ? [] : sessionToolDefs(sessions, notes)).map((def) => published(def, true)),
  ...connectorTools().map((tool) => (BOX_LOADED.has(tool.name) ? { ...tool, _meta: ALWAYS_LOAD } : tool)),
];
