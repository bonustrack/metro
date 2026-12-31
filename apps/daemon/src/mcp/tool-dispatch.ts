import { createHash } from 'node:crypto';
import { Line } from '@metro-labs/core/lines';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { gatherAccounts } from './accounts.js';
import {
  STATIONS,
  accountStationCapabilities,
} from '../stations/registry.js';
import type { Station, StationTool, ToolResult } from '@metro-labs/core/stations/types';
import { declaredGroup, listedTools, stationForTool, type PublishedTool } from './tool-catalog.js';
import { channelDecision, policyGate, withEffectivePolicy } from './policy-gate.js';
import { settlePromptsFor } from '../approvals/pending.js';
import { errResult, makeCtx, okJson, toErr } from './ctx.js';
import { dispatchMessageTool, type ToolHooks } from './call-tools.js';
import { dispatchListMembers } from './member-tools.js';
import {
  dispatchAddMembers,
  dispatchCreateGroup,
  dispatchInviteLink,
  dispatchRemoveMembers,
} from './group-tools.js';
import { dispatchCreateUpload } from './upload-tool.js';
import { dispatchSetProfile, profileCapabilities } from './profile-tool.js';
import { dispatchGetProfile, profileScopeLine } from './profile-lookup.js';
import { callTargetDenied, lineTargetDenied } from '../agents/scope.js';
import { CONNECTOR_LINE_REFUSAL } from '../channels/connector-event.js';
import { SOURCE_KEYS } from '../stations/attach-resolve.js';
import { decodedLengthOf } from '../stations/attach-inline.js';
import { log } from '@metro-labs/core/log';
import {
  allowedAgents,
  currentIdentity,
  type RequestIdentity,
} from './request-identity.js';
import { str } from '@metro-labs/core/str';
import { channelArgsError, channelScopeDenied, dispatchListChannels } from './channel-tool.js';
import { callConnectorTool, connectorToolsVersion, forwardedTool, SERVER_TOOLS, servedTool, SKILL_TOOLS } from '../mcp-server/connector-tools.js';
import { errorResult, type ConnectorResult } from '../mcp-server/answers.js';
import { callSkillTool } from '../mcp-server/skill-client.js';
import { skillUseMeta, skillUseOf } from '@metro-labs/core/skill-use';
import { markChatCalls } from '../mcp-server/chat-marks.js';
import { callAskers } from '../mcp-server/chat-askers.js';
import { connectorCallAnswered } from './server-approvals.js';
import { chatCallMeta, TOOL_CALL } from '@metro-labs/http/mcp-server-protocol';
import { askersMeta, callThread, forwardCall, OLD_MEMORY_TOOL, OLD_MEMORY_TOOLS } from './forward-tools.js';
import { COMPUTER_TOOLS, runComputerTool } from '../computer/tools.js';
import type { ComputerResult } from '../computer/media.js';
import type { ComputerMode } from '../computer/session.js';
import { generateVideo } from './video-tool.js';
import { CHAT_TOOLS, PRIVATE_CHAT_TOOLS, runChatTool } from './chat-tools.js';
import { BROWSER_DEF, runBrowserTool } from './browser-tool.js';
import { runSessionTool, SESSION_TOOLS } from './session-tools.js';
import { runWorkerTool, WORKER_TOOLS } from './worker-tools.js';

interface CallRequest {
  params: { name: string; arguments?: Record<string, unknown>; _meta?: unknown };
}

const STATION_TOOLS = new Map<
  string,
  { station: Station; tool: StationTool }
>();
for (const s of STATIONS)
  for (const t of s.tools) STATION_TOOLS.set(t.name, { station: s, tool: t });

const CORE_DISPATCH: Record<
  string,
  (a: Record<string, unknown>) => Promise<ToolResult>
> = {
  list_members: dispatchListMembers,
  list_channels: dispatchListChannels,
  create_group: dispatchCreateGroup,
  add_members: dispatchAddMembers,
  remove_members: dispatchRemoveMembers,
  export_invite: dispatchInviteLink,
  create_upload: dispatchCreateUpload,
  set_profile: dispatchSetProfile,
  get_profile: dispatchGetProfile,
};

export const toolList = (chat = false, computer?: ComputerMode, chatTools = false, ephemeral = false, sessions = false): { tools: PublishedTool[] } => ({ tools: listedTools(chat, computer, chatTools, ephemeral, sessions) });

let schemaSignature: { version: string; value: string } | undefined;

export const toolSchemaSignature = (): string => {
  const version = String(connectorToolsVersion());
  if (schemaSignature?.version !== version)
    schemaSignature = { version, value: createHash('sha256').update(JSON.stringify(toolList())).digest('hex').slice(0, 16) };
  return schemaSignature.value;
};

async function handleListAccounts(
  identity: RequestIdentity | undefined,
): Promise<ToolResult> {
  try {
    return okJson({
      accounts: withEffectivePolicy(await gatherAccounts(allowedAgents(identity))),
      capabilities: accountStationCapabilities(),
      profiles: profileCapabilities(),
    });
  } catch (e) {
    return errResult(`metro list_accounts failed: ${String(e)}`);
  }
}

export function scopeDenied(
  identity: RequestIdentity | undefined,
  name: string,
  args: Record<string, unknown>,
): boolean {
  const allowed = allowedAgents(identity);
  if (name === 'list_channels') return channelScopeDenied(allowed, args);
  if (name === 'get_profile') {
    const line = profileScopeLine(args);
    return line === undefined || callTargetDenied(allowed, Line.station(line) ?? '', { line });
  }
  const station = stationForTool(name, args);
  if (station !== undefined) return callTargetDenied(allowed, station, args);
  return lineTargetDenied(allowed, args);
}

const sourceOf = (entry: unknown): string => {
  const att = (entry ?? {}) as Record<string, unknown>;
  const named = SOURCE_KEYS.filter(
    (k) => typeof att[k] === 'string' && att[k] !== '',
  );
  if (named.length === 0) return 'none';
  return named
    .map((k) =>
      k === 'data' ? `data(${decodedLengthOf(String(att.data))}B)` : k,
    )
    .join('+');
};

export const attachmentShape = (
  a: Record<string, unknown>,
): string[] | undefined =>
  Array.isArray(a.attachments) ? a.attachments.map(sourceOf) : undefined;

function logToolFailure(
  name: string,
  a: Record<string, unknown>,
  result: ToolResult,
  secret: boolean,
): void {
  if (secret) {
    log.warn({ tool: name }, 'mcp: tool call failed in a private chat');
    return;
  }
  log.warn(
    {
      tool: name,
      agents: [...allowedAgents(currentIdentity())],
      line: str(a.line),
      attachments: attachmentShape(a),
      err: result.content[0]?.text,
    },
    'mcp: tool call failed',
  );
}

const ACCOUNT_SHAPE = 'metro: `account` must be the id of one of your accounts, as text; list_accounts names them';

interface GivenCall {
  args: Record<string, unknown>;
  approval: unknown;
}

function givenCall(raw: Record<string, unknown> | undefined): GivenCall | undefined {
  const { approval, ...given } = raw ?? {};
  const account = given.account;
  if (account === undefined || (typeof account === 'string' && account !== '')) return { args: given, approval };
  if (account !== null && account !== '') return undefined;
  return { args: Object.fromEntries(Object.entries(given).filter(([key]) => key !== 'account')), approval };
}

function argsRefusal(name: string, a: Record<string, unknown>): ToolResult | undefined {
  if (typeof a.line === 'string' && Line.isConnector(a.line)) return errResult(CONNECTOR_LINE_REFUSAL);
  return name === 'list_channels' ? channelArgsError(a) : undefined;
}

async function chatAskersOf(name: string, a: Record<string, unknown>, meta: unknown, hooks: ToolHooks): Promise<string[] | null> {
  if (hooks.chat !== true) return null;
  return channelDecision(name, a).access === 'ask' ? callAskers(meta, hooks.stream) : [];
}

const SESSION_ONLY = [new Set([BROWSER_DEF.name]), COMPUTER_TOOLS, CHAT_TOOLS, SESSION_TOOLS, WORKER_TOOLS];

async function runTool(
  req: CallRequest,
  hooks: ToolHooks,
): Promise<ToolResult> {
  const name = req.params.name;
  if (declaredGroup(name) === undefined || SESSION_ONLY.some((tools) => tools.has(name))) return errResult(`unknown tool: ${name}`);
  const given = givenCall(req.params.arguments);
  if (given === undefined) return errResult(ACCOUNT_SHAPE);
  const { args: a, approval } = given;
  const refused = argsRefusal(name, a);
  if (refused) return refused;
  const identity = currentIdentity();
  if (name !== 'list_accounts' && scopeDenied(identity, name, a))
    return errResult('metro: this account is outside your authorized scope');

  settlePromptsFor(name, req.params.arguments ?? {});
  const blocked = policyGate(name, a, approval, await chatAskersOf(name, a, req.params._meta, hooks));
  if (blocked) return blocked;

  return dispatchTool(name, a, identity, hooks);
}

async function dispatchTool(
  name: string,
  a: Record<string, unknown>,
  identity: RequestIdentity | undefined,
  hooks: ToolHooks,
): Promise<ToolResult> {
  const owned = STATION_TOOLS.get(name);
  if (owned) {
    try {
      return await owned.tool.handle(a, makeCtx(owned.station.name));
    } catch (e) {
      return toErr(name, e);
    }
  }
  const core = CORE_DISPATCH[name];
  if (core) return core(a);
  if (name === 'list_accounts') return handleListAccounts(identity);
  return dispatchMessageTool(name, a, hooks);
}

export async function callToolHandler(
  req: CallRequest,
  hooks: ToolHooks = {},
): Promise<ToolResult> {
  if (req.params.name === 'generate_video') {
    if (hooks.ephemeral === true) return errResult('Private chats cannot make videos, because Metro keeps every video job.');
    if (hooks.chat !== true || hooks.stream === undefined || currentIdentity() === undefined) return errResult('Video generation needs a metro.box chat.');
    const args = req.params.arguments ?? {};
    settlePromptsFor(req.params.name, args);
    return generateVideo(args, hooks.stream, await callAskers(req.params._meta, hooks.stream));
  }
  const result = await runTool(req, hooks);
  if (result.isError === true)
    logToolFailure(req.params.name, req.params.arguments ?? {}, result, hooks.ephemeral === true);
  return result;
}

const forwardAskers = (req: CallRequest, hooks: ToolHooks): Promise<string[] | null> =>
  hooks.chat === true ? callAskers(req.params._meta, hooks.stream) : Promise.resolve(null);

const EPHEMERAL_MEMORY_READ = new Set(['view', 'search']);
const EPHEMERAL_MEMORY_DENIED = 'This is a private chat, so memory is read-only here.';
const EPHEMERAL_CHAT_TOOL_DENIED = 'Private chats cannot be renamed or tagged.';

const memoryWriteBlocked = (name: string, args: Record<string, unknown>, hooks: ToolHooks): boolean =>
  hooks.ephemeral === true && name === 'memory' && (typeof args.command !== 'string' || !EPHEMERAL_MEMORY_READ.has(args.command));

async function forwardedToolHandler(req: CallRequest, hooks: ToolHooks): Promise<ConnectorResult> {
  const args = req.params.arguments ?? {};
  if (memoryWriteBlocked(req.params.name, args, hooks)) return errorResult(EPHEMERAL_MEMORY_DENIED);
  settlePromptsFor(req.params.name, args);
  return forwardCall(req.params.name, args, { thread: callThread(req.params, hooks.chat === true), askers: await forwardAskers(req, hooks) });
}

async function chatConnectorCall(req: CallRequest, args: Record<string, unknown>, hooks: ToolHooks): Promise<ConnectorResult> {
  const users = await callAskers(req.params._meta, hooks.stream);
  const marks = markChatCalls(args, users);
  const result = await callConnectorTool(req.params.name, args, {}, chatCallMeta(users));
  connectorCallAnswered(result, { marks, users });
  return result;
}

async function sessionConnectorCall(args: Record<string, unknown>): Promise<ConnectorResult> {
  const result = await callConnectorTool(TOOL_CALL, args);
  connectorCallAnswered(result, null);
  return result;
}

async function skillToolCall(req: CallRequest, args: Record<string, unknown>, hooks: ToolHooks): Promise<ConnectorResult> {
  const name = req.params.name;
  if (!servedTool(name)) return errorResult(`unknown tool: ${name}`);
  const { by } = skillUseOf(req.params);
  const use = skillUseMeta({ thread: callThread(req.params, hooks.chat === true), by });
  return callSkillTool(name, args, { ...use, ...askersMeta(await forwardAskers(req, hooks)) });
}

async function searchToolCall(req: CallRequest, args: Record<string, unknown>, hooks: ToolHooks): Promise<ConnectorResult> {
  const askers = await forwardAskers(req, hooks);
  return callConnectorTool(req.params.name, args, {}, askers === null ? null : askersMeta(askers));
}

function connectorToolHandler(req: CallRequest, hooks: ToolHooks): Promise<ConnectorResult> {
  const args = req.params.arguments ?? {};
  settlePromptsFor(req.params.name, args);
  if (SKILL_TOOLS.has(req.params.name)) return skillToolCall(req, args, hooks);
  if (req.params.name !== TOOL_CALL) return searchToolCall(req, args, hooks);
  return hooks.chat === true ? chatConnectorCall(req, args, hooks) : sessionConnectorCall(args);
}

function computerToolHandler(req: CallRequest, hooks: ToolHooks, cancel?: AbortSignal): Promise<ComputerResult> {
  const name = req.params.name;
  const session = hooks.computer;
  if (session === undefined) return Promise.resolve(errResult(`unknown tool: ${name}`));
  const args = req.params.arguments ?? {};
  settlePromptsFor(name, args);
  return runComputerTool(name, args, session, undefined, cancel);
}

const chatToolHandler = (req: CallRequest, hooks: ToolHooks): Promise<ToolResult> => {
  if (hooks.chatTools !== true) return Promise.resolve(errResult(`unknown tool: ${req.params.name}`));
  if (hooks.ephemeral === true && !PRIVATE_CHAT_TOOLS.has(req.params.name)) return Promise.resolve(errResult(EPHEMERAL_CHAT_TOOL_DENIED));
  return runChatTool(req.params.name, req.params.arguments ?? {}, hooks.stream);
};

async function sessionToolHandler(req: CallRequest, hooks: ToolHooks): Promise<ComputerResult> {
  const { name, arguments: args = {} } = req.params;
  if (hooks.chat !== true || hooks.stream === undefined || hooks.ephemeral === true) return errResult(`unknown tool: ${name}`);
  settlePromptsFor(name, args);
  const users = await callAskers(req.params._meta, hooks.stream);
  if (name === BROWSER_DEF.name) return runBrowserTool(args, hooks.stream, users);
  return (WORKER_TOOLS.has(name) ? runWorkerTool : runSessionTool)(name, args, hooks.stream, users);
}

const TOOL_LIST_CHANGED = 'notifications/tools/list_changed';

export interface SchemaNotice {
  markCurrent: () => void;
  deliver: (send: () => Promise<void>) => void;
}

interface NotifyingExtra {
  sendNotification: (n: { method: string }) => Promise<void>;
  signal?: AbortSignal;
}

export function registerToolHandlers(
  server: Server,
  notice?: SchemaNotice,
  hooks: ToolHooks = {},
): void {
  server.setRequestHandler(ListToolsRequestSchema, () => {
    notice?.markCurrent();
    return toolList(hooks.chat === true, hooks.computer?.mode, hooks.chatTools === true, hooks.ephemeral === true, hooks.chat === true && hooks.stream !== undefined);
  });
  server.setRequestHandler(
    CallToolRequestSchema,
    ((
      req: CallRequest,
      extra: NotifyingExtra,
    ): Promise<ToolResult | ConnectorResult | ComputerResult> => {
      notice?.deliver(() =>
        extra.sendNotification({ method: TOOL_LIST_CHANGED }),
      );
      const name = req.params.name;
      if (OLD_MEMORY_TOOLS.has(name)) return Promise.resolve(errorResult(OLD_MEMORY_TOOL));
      if (COMPUTER_TOOLS.has(name)) return computerToolHandler(req, hooks, extra.signal);
      if (CHAT_TOOLS.has(name)) return chatToolHandler(req, hooks);
      if (name === BROWSER_DEF.name || SESSION_TOOLS.has(name) || WORKER_TOOLS.has(name)) return sessionToolHandler(req, hooks);
      if (SERVER_TOOLS.has(name)) return connectorToolHandler(req, hooks);
      return forwardedTool(name) === undefined ? callToolHandler(req, hooks) : forwardedToolHandler(req, hooks);
    }) as Parameters<typeof server.setRequestHandler>[1],
  );
}
