import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { mcpCallsOf, mcpFindRequestOf, MEMORY_METHOD, MEMORY_TOOL, RULES_METHOD, SESSIONS_TOOL, SKILL_SAVE_TOOL } from '@metro-labs/http/mcp-server-protocol';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import { callTools } from './call.js';
import { agentConnectors, labelsOf } from './catalog.js';
import { chatTurnOf, type ChatTurn } from './chat-turn.js';
import type { McpDeps } from './deps.js';
import { findTools } from './find.js';
import { callerTag, type McpIdentity } from './identity.js';
import { LIST_CONNECTORS, listConnectors, listConnectorsTool, listRequestOf } from './list.js';
import type { BuiltinSkill } from './builtin-skills.js';
import { runMemoryTool } from './memory.js';
import { memorySection } from './memory-section.js';
import { runSessionsTool } from './sessions.js';
import { runSkillSave } from './skill-save.js';
import { agentSkillTools, runSkillTool, SKILL_TOOLS } from './skills.js';
import type { Held, Wanted } from './token.js';
import { errorResult, type ToolResult } from './tool-result.js';
import { mcpServerTools, memoryTool, skillSaveTool, type McpServerTool } from '@metro-labs/http/mcp-server-tools';
import { approvalPlace, instructionsFor, mayUseConnectors, mayUseMemory, TOOL_CALL, TOOL_SEARCH } from './tools.js';

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Reply = Record<string, unknown>;
type RequestId = string | number | null;

export interface BoxSignals {
  version: string | null;
  builtins: boolean;
}

interface RpcContext {
  deps: McpDeps;
  identity: McpIdentity;
  held: Held;
  box: BoxSignals;
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const failure = (id: RequestId, code: number, message: string): Reply => ({ jsonrpc: '2.0', id, error: { code, message } });

function initialize(params: Record<string, unknown>, identity: McpIdentity): Reply {
  const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
  return {
    protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: 'metro', version: METRO_VERSION },
    instructions: instructionsFor(identity),
  };
}

async function runTool(ctx: RpcContext, name: string, params: Record<string, unknown>): Promise<ToolResult> {
  const args = params.arguments ?? {};
  if (name === TOOL_SEARCH) {
    let request;
    try { request = mcpFindRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
    return findTools(ctx.deps, ctx.identity, request, await turnOf(ctx, params), ctx.held.connectors);
  }
  if (name === LIST_CONNECTORS) {
    let request;
    try { request = listRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
    return listConnectors(ctx.deps, ctx.identity, request, await turnOf(ctx, params), ctx.held.connectors);
  }
  let calls;
  try { calls = mcpCallsOf(args); } catch (err) { return errorResult(errMsg(err)); }
  return callTools(ctx.deps, ctx.identity, calls, await turnOf(ctx, params), ctx.held.connectors);
}

const CONNECTOR_TOOLS: ReadonlySet<string> = new Set([TOOL_SEARCH, TOOL_CALL, LIST_CONNECTORS]);
const MEMORY_SKILL = 'memory';

function unknownTool(ctx: RpcContext, name: string): RpcError {
  const held = mayUseConnectors(ctx.identity) ? `This server has ${isMemberIdentity(ctx.identity) ? 'tool_search, tool_call and list_connectors, and skill and skill_file when skills are shared with you' : `tool_search, tool_call, list_connectors and ${SKILL_SAVE_TOOL}, and skill and skill_file for an agent with skills`}.` : 'This access key may use only the memory tool.';
  return new RpcError(-32602, `Unknown tool: ${name.slice(0, 64)}. ${held}`);
}

const keyHeld = (identity: McpIdentity): boolean => isMemberIdentity(identity) || isTokenIdentity(identity);

const turnOf = (ctx: RpcContext, params: Record<string, unknown>): Promise<ChatTurn> => chatTurnOf(ctx.deps, ctx.identity, params);

function builtinSkills(ctx: RpcContext): readonly BuiltinSkill[] {
  const { builtins } = ctx.deps;
  if (keyHeld(ctx.identity)) return mayUseMemory(ctx.identity) ? builtins.skills : builtins.skills.filter((skill) => skill.name !== MEMORY_SKILL);
  return ctx.box.builtins ? builtins.skills : [];
}

async function skillCall(ctx: RpcContext, name: string, params: Record<string, unknown>): Promise<ToolResult> {
  const answer = await runSkillTool(ctx.deps, ctx.identity, name, params, builtinSkills(ctx), (await turnOf(ctx, params)).access, ctx.held.skills);
  if (answer === null) throw unknownTool(ctx, name);
  return answer;
}

type Runner = (params: Record<string, unknown>) => Promise<ToolResult>;

function connectorRunner(ctx: RpcContext, name: string): Runner | null {
  const { identity } = ctx;
  if (SKILL_TOOLS.has(name)) return (params) => skillCall(ctx, name, params);
  if (CONNECTOR_TOOLS.has(name)) return (params) => runTool(ctx, name, params);
  if (name === SKILL_SAVE_TOOL && !isMemberIdentity(identity)) return (params) => runSkillSave(ctx.deps, identity, params);
  return null;
}

function runnerOf(ctx: RpcContext, name: string): Runner {
  const { identity } = ctx;
  if (name === SESSIONS_TOOL && !isMemberIdentity(identity) && !isTokenIdentity(identity)) return (params) => runSessionsTool(ctx.deps, identity, params);
  if (name === MEMORY_TOOL && mayUseMemory(ctx.identity)) return async (params) => runMemoryTool(ctx.deps, ctx.identity, params, await turnOf(ctx, params));
  const runner = mayUseConnectors(ctx.identity) ? connectorRunner(ctx, name) : null;
  if (runner === null) throw unknownTool(ctx, name);
  return runner;
}

async function toolCall(ctx: RpcContext, params: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof params.name === 'string' ? params.name : '';
  const run = runnerOf(ctx, name);
  try {
    return await run(params);
  } catch (err) {
    if (err instanceof RpcError) throw err;
    log.warn({ ...callerTag(ctx.identity), tool: name, err: errMsg(err) }, 'mcp: a tool failed');
    return errorResult('Metro could not run this right now. Try again in a few minutes.');
  }
}

async function connectorTools(ctx: RpcContext): Promise<McpServerTool[]> {
  const [connectors, skills] = await Promise.all([agentConnectors(ctx.deps, ctx.identity, null, ctx.held.connectors), agentSkillTools(ctx.deps, ctx.identity, builtinSkills(ctx), ctx.held.skills)]);
  const own = isMemberIdentity(ctx.identity) ? [] : [skillSaveTool()];
  return [...mcpServerTools(labelsOf(connectors), approvalPlace(ctx.identity)), listConnectorsTool(isMemberIdentity(ctx.identity)), ...skills, ...own];
}

async function toolList(ctx: RpcContext): Promise<McpServerTool[]> {
  const tools = mayUseConnectors(ctx.identity) ? await connectorTools(ctx) : [];
  return mayUseMemory(ctx.identity) ? [...tools, memoryTool(isMemberIdentity(ctx.identity))] : tools;
}

const ownServerOnly = (method: string, what: string): RpcError => new RpcError(-32601, `Method not found: ${method}. ${what} for an agent's own server.`);

function rules(ctx: RpcContext): Record<string, unknown> {
  const { identity } = ctx;
  if (isMemberIdentity(identity) || isTokenIdentity(identity)) throw ownServerOnly(RULES_METHOD, 'The metro rules are');
  log.info({ agent: identity.agent, version: ctx.box.version }, 'mcp: the metro rules were read');
  return { rules: ctx.deps.builtins.rules };
}

async function memory(ctx: RpcContext): Promise<Record<string, unknown>> {
  const { identity } = ctx;
  if (isMemberIdentity(identity) || isTokenIdentity(identity)) throw ownServerOnly(MEMORY_METHOD, 'The memory section is');
  const section = await memorySection(ctx.deps, identity);
  log.info({ agent: identity.agent, version: ctx.box.version }, 'mcp: the memory section was read');
  return { section };
}

async function result(ctx: RpcContext, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (method === 'initialize') return initialize(params, ctx.identity);
  if (method === RULES_METHOD) return rules(ctx);
  if (method === MEMORY_METHOD) return memory(ctx);
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: await toolList(ctx) };
  if (method === 'tools/call') return toolCall(ctx, params);
  throw new RpcError(-32601, `Method not found: ${method.slice(0, 64)}`);
}

const toolNameOf = (message: unknown): string | null => {
  if (!isRecord(message) || message.method !== 'tools/call' || !isRecord(message.params)) return null;
  return typeof message.params.name === 'string' ? message.params.name : null;
};

export function wantedBy(body: unknown): Wanted {
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  const lists = messages.some((message) => isRecord(message) && message.method === 'tools/list');
  const names = messages.map((message) => toolNameOf(message) ?? '');
  return { connectors: lists || names.some((name) => CONNECTOR_TOOLS.has(name)), skills: lists || names.some((name) => SKILL_TOOLS.has(name)) };
}

const idOf = (message: Record<string, unknown>): RequestId | undefined => {
  const id = message.id;
  return typeof id === 'string' || typeof id === 'number' || id === null ? id : undefined;
};

export async function answerMessage(ctx: RpcContext, message: unknown): Promise<Reply | null> {
  if (!isRecord(message) || message.jsonrpc !== '2.0') return failure(null, -32600, 'Invalid request');
  if (typeof message.method !== 'string') return null;
  if (!Object.hasOwn(message, 'id')) return null;
  const id = idOf(message);
  if (id === undefined || id === null) return failure(null, -32600, 'Invalid request id');
  const params = isRecord(message.params) ? message.params : {};
  try {
    return { jsonrpc: '2.0', id, result: await result(ctx, message.method, params) };
  } catch (err) {
    if (err instanceof RpcError) return failure(id, err.code, err.message);
    log.warn({ ...callerTag(ctx.identity), method: message.method, err: errMsg(err) }, 'mcp: a request failed');
    return failure(id, -32603, 'Internal error');
  }
}
