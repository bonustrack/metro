import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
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
import { LEGACY_VERSIONS, modernResult, privately, SERVER_INFO } from './revision.js';
import { METHOD_NOT_FOUND, RpcError } from './rpc-error.js';
import { skillEntries, skillEntry, skillResource, type SkillReader } from './skill-resources.js';
import { agentSkillTools, heldSkills, runSkillTool, SKILL_TOOLS } from './skills.js';
import type { Held, Wanted } from './token.js';
import { errorResult, type ToolResult } from './tool-result.js';
import { MODERN_VERSION, SKILLS_EXTENSION } from '@metro-labs/http/mcp-revision';
import { mcpServerTools, memoryTool, type McpServerTool } from '@metro-labs/http/mcp-server-tools';
import { skillSaveTool } from '@metro-labs/http/skill-save-tool';
import { approvalPlace, instructionsFor, mayUseConnectors, maySaveSkills, mayUseMemory, TOOL_CALL, TOOL_SEARCH } from './tools.js';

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
  modern: boolean;
}

export const failure = (id: RequestId, error: { code: number; message: string; data?: unknown }): Reply => ({ jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) } });

function initialize(params: Record<string, unknown>, identity: McpIdentity): Reply {
  const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
  return {
    protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: SERVER_INFO,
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
  const held = mayUseConnectors(ctx.identity) ? `This server has ${isMemberIdentity(ctx.identity) ? `tool_search, tool_call and list_connectors, ${maySaveSkills(ctx.identity) ? `${SKILL_SAVE_TOOL} for an admin, ` : ''}and skill and skill_file when skills are shared with you` : `tool_search, tool_call, list_connectors and ${SKILL_SAVE_TOOL}, and skill and skill_file for an agent with skills`}.` : 'This access key may use only the memory tool.';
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
  if (name === SKILL_SAVE_TOOL && maySaveSkills(identity)) return (params) => runSkillSave(ctx.deps, identity, params);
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
  const own = maySaveSkills(ctx.identity) ? [skillSaveTool(isMemberIdentity(ctx.identity) ? 'admin' : 'agent')] : [];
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

const LIST_TTL_MS = 60_000;
const SKILL_METHODS: ReadonlySet<string> = new Set(['skills/list', 'skills/get', 'resources/read']);

const discover = (identity: McpIdentity): Reply =>
  privately(LIST_TTL_MS, {
    supportedVersions: [MODERN_VERSION],
    capabilities: { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION]: {} } },
    instructions: instructionsFor(identity),
  });

async function skillReader(ctx: RpcContext, params: Record<string, unknown>): Promise<SkillReader> {
  const { deps, identity } = ctx;
  const box = !keyHeld(identity);
  if (!mayUseConnectors(identity)) return { deps, identity, box, held: null };
  return { deps, identity, box, held: await heldSkills(deps, identity, builtinSkills(ctx), (await turnOf(ctx, params)).access, ctx.held.skills) };
}

async function skillResult(ctx: RpcContext, method: string, params: Record<string, unknown>): Promise<Reply> {
  const reader = await skillReader(ctx, params);
  if (method === 'skills/list') return privately(LIST_TTL_MS, { skills: await skillEntries(reader) });
  if (method === 'skills/get') return privately(0, { skill: await skillEntry(reader, params.uri) });
  return privately(0, { contents: [await skillResource(reader, params.uri, params)] });
}

async function modern(ctx: RpcContext, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (method === 'server/discover') return discover(ctx.identity);
  if (method === 'tools/list') return privately(LIST_TTL_MS, { tools: await toolList(ctx) });
  if (method === 'tools/call') return toolCall(ctx, params);
  if (method === 'resources/list') return privately(LIST_TTL_MS, { resources: [] });
  if (method === 'resources/templates/list') return privately(LIST_TTL_MS, { resourceTemplates: [] });
  if (SKILL_METHODS.has(method)) return skillResult(ctx, method, params);
  throw unknownMethod(method);
}

const unknownMethod = (method: string): RpcError => new RpcError(METHOD_NOT_FOUND, `Method not found: ${method.slice(0, 64)}`);

async function legacy(ctx: RpcContext, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (method === 'initialize') return initialize(params, ctx.identity);
  if (method === RULES_METHOD) return rules(ctx);
  if (method === MEMORY_METHOD) return memory(ctx);
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: await toolList(ctx) };
  if (method === 'tools/call') return toolCall(ctx, params);
  throw unknownMethod(method);
}

const toolNameOf = (message: unknown): string | null => {
  if (!isRecord(message) || message.method !== 'tools/call' || !isRecord(message.params)) return null;
  return typeof message.params.name === 'string' ? message.params.name : null;
};

export function wantedBy(body: unknown): Wanted {
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  const lists = messages.some((message) => isRecord(message) && message.method === 'tools/list');
  const files = messages.some((message) => isRecord(message) && SKILL_METHODS.has(String(message.method)));
  const names = messages.map((message) => toolNameOf(message) ?? '');
  return { connectors: lists || names.some((name) => CONNECTOR_TOOLS.has(name)), skills: lists || files || names.some((name) => SKILL_TOOLS.has(name)) };
}

const idOf = (message: Record<string, unknown>): RequestId | undefined => {
  const id = message.id;
  return typeof id === 'string' || typeof id === 'number' || id === null ? id : undefined;
};

const answered = async (ctx: RpcContext, method: string, params: Record<string, unknown>): Promise<unknown> => (ctx.modern ? modernResult(await modern(ctx, method, params)) : legacy(ctx, method, params));

export async function answerMessage(ctx: RpcContext, message: unknown): Promise<Reply | null> {
  if (!isRecord(message) || message.jsonrpc !== '2.0') return failure(null, { code: -32600, message: 'Invalid request' });
  if (typeof message.method !== 'string') return null;
  if (!Object.hasOwn(message, 'id')) return null;
  const id = idOf(message);
  if (id === undefined || id === null) return failure(null, { code: -32600, message: 'Invalid request id' });
  const params = isRecord(message.params) ? message.params : {};
  try {
    return { jsonrpc: '2.0', id, result: await answered(ctx, message.method, params) };
  } catch (err) {
    if (err instanceof RpcError) return failure(id, err);
    log.warn({ ...callerTag(ctx.identity), method: message.method, err: errMsg(err) }, 'mcp: a request failed');
    return failure(id, { code: -32603, message: 'Internal error' });
  }
}
