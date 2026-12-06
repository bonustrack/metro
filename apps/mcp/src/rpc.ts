import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { chatAskersOf, mcpCallsOf, mcpFindRequestOf, MEMORY_METHOD, MEMORY_TOOL, RULES_METHOD } from '@metro-labs/http/mcp-server-protocol';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { DeliveryIdentity } from '@metro-labs/connectors/db/connector-delivery';
import { callTools } from './call.js';
import { agentConnectors, labelsOf } from './catalog.js';
import type { McpDeps } from './deps.js';
import { findTools } from './find.js';
import { LIST_CONNECTORS, listConnectors, listConnectorsTool, listRequestOf } from './list.js';
import type { BuiltinSkill } from './builtin-skills.js';
import { runMemoryTool } from './memory.js';
import { memorySection } from './memory-section.js';
import { agentSkillTools, runSkillTool, SKILL_TOOLS } from './skills.js';
import { errorResult, type ToolResult } from './tool-result.js';
import { mcpServerTools, memoryTool, type McpServerTool } from '@metro-labs/http/mcp-server-tools';
import { approvalPlace, instructionsFor, mayUseConnectors, mayUseMemory, TOOL_CALL, TOOL_SEARCH } from './tools.js';

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Reply = Record<string, unknown>;
type RequestId = string | number | null;

export interface BoxSignals {
  version: string | null;
  builtins: boolean;
  memoryTool: boolean;
}

interface RpcContext {
  deps: McpDeps;
  identity: DeliveryIdentity;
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

function initialize(params: Record<string, unknown>, identity: DeliveryIdentity): Reply {
  const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
  return {
    protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: 'metro', version: METRO_VERSION },
    instructions: instructionsFor(identity),
  };
}

async function runTool(ctx: RpcContext, name: string, args: unknown, askers: string[] | null): Promise<ToolResult> {
  if (name === TOOL_SEARCH) {
    let request;
    try { request = mcpFindRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
    return findTools(ctx.deps, ctx.identity, request);
  }
  if (name === LIST_CONNECTORS) {
    let request;
    try { request = listRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
    return listConnectors(ctx.deps, ctx.identity, request);
  }
  let calls;
  try { calls = mcpCallsOf(args); } catch (err) { return errorResult(errMsg(err)); }
  return callTools(ctx.deps, ctx.identity, calls, askers);
}

const CONNECTOR_TOOLS = new Set([TOOL_SEARCH, TOOL_CALL, LIST_CONNECTORS]);
const MEMORY_SKILL = 'memory';

function unknownTool(ctx: RpcContext, name: string): RpcError {
  const held = mayUseConnectors(ctx.identity) ? 'This server has tool_search, tool_call and list_connectors, and skill and skill_file for an agent with skills.' : 'This access key may use only the memory tool.';
  return new RpcError(-32602, `Unknown tool: ${name.slice(0, 64)}. ${held}`);
}

function builtinSkills(ctx: RpcContext): readonly BuiltinSkill[] {
  const { builtins } = ctx.deps;
  if (isTokenIdentity(ctx.identity)) return mayUseMemory(ctx.identity) ? builtins.skills : builtins.skills.filter((skill) => skill.name !== MEMORY_SKILL);
  if (!ctx.box.builtins) return [];
  return ctx.box.memoryTool ? builtins.skills : builtins.withMemoryCopy;
}

async function skillCall(ctx: RpcContext, name: string, params: Record<string, unknown>): Promise<ToolResult> {
  const answer = await runSkillTool(ctx.deps, ctx.identity, name, params, builtinSkills(ctx));
  if (answer === null) throw unknownTool(ctx, name);
  return answer;
}

type Runner = (params: Record<string, unknown>) => Promise<ToolResult>;

function runnerOf(ctx: RpcContext, name: string): Runner {
  if (name === MEMORY_TOOL && mayUseMemory(ctx.identity)) return (params) => runMemoryTool(ctx.deps.memory, ctx.identity, params);
  if (!mayUseConnectors(ctx.identity)) throw unknownTool(ctx, name);
  if (SKILL_TOOLS.has(name)) return (params) => skillCall(ctx, name, params);
  if (CONNECTOR_TOOLS.has(name)) return (params) => runTool(ctx, name, params.arguments ?? {}, isTokenIdentity(ctx.identity) ? null : chatAskersOf(params));
  throw unknownTool(ctx, name);
}

async function toolCall(ctx: RpcContext, params: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof params.name === 'string' ? params.name : '';
  const run = runnerOf(ctx, name);
  try {
    return await run(params);
  } catch (err) {
    if (err instanceof RpcError) throw err;
    log.warn({ agent: ctx.identity.agent, tool: name, err: errMsg(err) }, 'mcp: a tool failed');
    return errorResult('Metro could not run this right now. Try again in a few minutes.');
  }
}

async function connectorTools(ctx: RpcContext): Promise<McpServerTool[]> {
  const [connectors, skills] = await Promise.all([agentConnectors(ctx.deps, ctx.identity), agentSkillTools(ctx.deps, ctx.identity, builtinSkills(ctx))]);
  return [...mcpServerTools(labelsOf(connectors), approvalPlace(ctx.identity)), listConnectorsTool, ...skills];
}

async function toolList(ctx: RpcContext): Promise<McpServerTool[]> {
  const tools = mayUseConnectors(ctx.identity) ? await connectorTools(ctx) : [];
  return mayUseMemory(ctx.identity) ? [...tools, memoryTool()] : tools;
}

const ownServerOnly = (method: string, what: string): RpcError => new RpcError(-32601, `Method not found: ${method}. ${what} for an agent's own server.`);

function rules(ctx: RpcContext): Record<string, unknown> {
  if (isTokenIdentity(ctx.identity)) throw ownServerOnly(RULES_METHOD, 'The metro rules are');
  log.info({ agent: ctx.identity.agent, version: ctx.box.version }, 'mcp: the metro rules were read');
  return { rules: ctx.deps.builtins.rules };
}

async function memory(ctx: RpcContext): Promise<Record<string, unknown>> {
  if (isTokenIdentity(ctx.identity)) throw ownServerOnly(MEMORY_METHOD, 'The memory section is');
  const section = await memorySection({ memory: ctx.deps.memory, owner: ctx.identity.owner, agent: ctx.identity.agent });
  log.info({ agent: ctx.identity.agent, version: ctx.box.version }, 'mcp: the memory section was read');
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
    log.warn({ agent: ctx.identity.agent, method: message.method, err: errMsg(err) }, 'mcp: a request failed');
    return failure(id, -32603, 'Internal error');
  }
}
