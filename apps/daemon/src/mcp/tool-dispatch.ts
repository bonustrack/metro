import { createHash } from 'node:crypto';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { ToolResult } from '@metro-labs/core/tool';
import { listedTools, type PublishedTool } from './tool-catalog.js';
import { settlePromptsFor } from '../approvals/pending.js';
import { errResult } from './ctx.js';
import { currentIdentity } from './request-identity.js';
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
import type { ComputerMode, ComputerSession } from '../computer/session.js';
import { VIDEO_TOOL } from './video-schema.js';
import { generateVideo } from './video-tool.js';
import { CHAT_TOOLS, PRIVATE_CHAT_TOOLS, runChatTool } from './chat-tools.js';
import { BROWSER_DEF, runBrowserTool } from './browser-tool.js';
import { PHONE_BROWSER_DEF, runPhoneBrowserTool } from './phone-browser-tool.js';
import { NOTES_DEF, runNotesTool, sharesNotes } from './notes-tool.js';
import { runSessionTool, SESSION_TOOLS } from './session-tools.js';
import { runWorkerTool, WORKER_TOOLS } from './worker-tools.js';

interface CallRequest {
  params: { name: string; arguments?: Record<string, unknown>; _meta?: unknown };
}

export const toolList = (chat = false, computer?: ComputerMode, chatTools = false, ephemeral = false, sessions = false, notes = false): { tools: PublishedTool[] } => ({ tools: listedTools(chat, computer, chatTools, ephemeral, sessions, notes) });

let schemaSignature: { version: string; value: string } | undefined;

export const toolSchemaSignature = (): string => {
  const version = String(connectorToolsVersion());
  if (schemaSignature?.version !== version)
    schemaSignature = { version, value: createHash('sha256').update(JSON.stringify(toolList())).digest('hex').slice(0, 16) };
  return schemaSignature.value;
};

export interface ToolHooks {
  chat?: boolean;
  computer?: ComputerSession;
  stream?: string;
  chatTools?: boolean;
  ephemeral?: boolean;
}

async function videoToolHandler(req: CallRequest, hooks: ToolHooks): Promise<ToolResult> {
  if (hooks.ephemeral === true) return errResult('Private chats cannot make videos, because Metro keeps every video job.');
  if (hooks.chat !== true || hooks.stream === undefined || currentIdentity() === undefined) return errResult('Video generation needs a metro.box chat.');
  const args = req.params.arguments ?? {};
  settlePromptsFor(req.params.name, args);
  return generateVideo(args, hooks.stream, await callAskers(req.params._meta, hooks.stream));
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

const BROWSER_TOOLS = new Map([[BROWSER_DEF.name, runBrowserTool], [PHONE_BROWSER_DEF.name, runPhoneBrowserTool]]);

async function sessionToolHandler(req: CallRequest, hooks: ToolHooks): Promise<ComputerResult> {
  const { name, arguments: args = {} } = req.params;
  if (hooks.chat !== true || hooks.stream === undefined || hooks.ephemeral === true) return errResult(`unknown tool: ${name}`);
  settlePromptsFor(name, args);
  if (name === NOTES_DEF.name) return runNotesTool(args, hooks.stream);
  const users = await callAskers(req.params._meta, hooks.stream);
  const browser = BROWSER_TOOLS.get(name);
  if (browser !== undefined) return browser(args, hooks.stream, users);
  return (WORKER_TOOLS.has(name) ? runWorkerTool : runSessionTool)(name, args, hooks.stream, users);
}

const isSessionTool = (name: string): boolean => BROWSER_TOOLS.has(name) || name === NOTES_DEF.name || SESSION_TOOLS.has(name) || WORKER_TOOLS.has(name);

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
    return toolList(hooks.chat === true, hooks.computer?.mode, hooks.chatTools === true, hooks.ephemeral === true, hooks.chat === true && hooks.stream !== undefined, hooks.chat === true && sharesNotes(hooks.stream));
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
      if (isSessionTool(name)) return sessionToolHandler(req, hooks);
      if (SERVER_TOOLS.has(name)) return connectorToolHandler(req, hooks);
      if (name === VIDEO_TOOL.name) return videoToolHandler(req, hooks);
      return forwardedTool(name) === undefined ? Promise.resolve(errResult(`unknown tool: ${name}`)) : forwardedToolHandler(req, hooks);
    }) as Parameters<typeof server.setRequestHandler>[1],
  );
}
