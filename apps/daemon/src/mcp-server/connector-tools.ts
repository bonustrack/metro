import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { FORWARD_META, SKILL_FILE_TOOL, SKILL_TOOL } from '@metro-labs/core/skill-use';
import type { ToolGroup } from '@metro-labs/core/stations/types';
import { TOOL_CALL, TOOL_SEARCH } from '@metro-labs/http/mcp-server-protocol';
import { mcpServerTools, type McpServerTool } from '@metro-labs/http/mcp-server-tools';
import { askServer, type ServerAnswer, type ServerDeps } from './rpc.js';

export const SKILL_TOOLS: ReadonlySet<string> = new Set([SKILL_TOOL, SKILL_FILE_TOOL]);
export const SERVER_TOOLS: ReadonlySet<string> = new Set([TOOL_SEARCH, TOOL_CALL, ...SKILL_TOOLS]);

export const CALL_TIMEOUT_MS = 120_000;
const LIST_TIMEOUT_MS = 15_000;
const REFRESH_MS = 5 * 60_000;
export const FORWARD_MAX = 8;
const FORWARD_NAME = /^[a-z0-9_]{1,32}$/;

export const NOT_SET_UP = 'Connectors are not set up on this agent yet: it links to its organization once an admin of the organization opens its page on metro.box. Try again after that.';
export const UNAVAILABLE = 'mcp.metro.box is unavailable, try again.';

export interface ConnectorResult {
  [key: string]: unknown;
  content: unknown[];
  isError?: boolean;
}

const FALLBACK = mcpServerTools(null);
let current: McpServerTool[] = FALLBACK;
let forwarded: McpServerTool[] = [];
let version = 0;
let reserved: ReadonlySet<string> = new Set();
const clashes = new Set<string>();
const listeners = new Set<() => void>();

export function reserveToolNames(names: Iterable<string>): void {
  reserved = new Set(names);
}

export const connectorTools = (): McpServerTool[] => current;

export const connectorToolsVersion = (): number => version;

export function onConnectorToolsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function toolOf(raw: unknown, fallback: McpServerTool): McpServerTool | null {
  if (!isRecord(raw) || typeof raw.description !== 'string' || !isRecord(raw.inputSchema)) return null;
  return {
    name: fallback.name,
    title: typeof raw.title === 'string' ? raw.title : fallback.title,
    description: raw.description,
    inputSchema: raw.inputSchema,
    annotations: isRecord(raw.annotations) ? raw.annotations : fallback.annotations,
  };
}

function servedToolOf(raw: unknown): McpServerTool[] {
  if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.description !== 'string' || !isRecord(raw.inputSchema)) return [];
  const title = typeof raw.title === 'string' ? raw.title : raw.name;
  const annotations = isRecord(raw.annotations) ? raw.annotations : {};
  return [{ name: raw.name, title, description: raw.description, inputSchema: raw.inputSchema, annotations, ...(isRecord(raw._meta) ? { _meta: raw._meta } : {}) }];
}

const marked = (raw: unknown): boolean => isRecord(raw) && isRecord(raw._meta) && raw._meta[FORWARD_META] === true && typeof raw.name === 'string' && FORWARD_NAME.test(raw.name) && !SERVER_TOOLS.has(raw.name);

function keptLocal(name: string): boolean {
  if (!reserved.has(name)) return false;
  if (!clashes.has(name)) log.warn({ tool: name }, 'mcp-server: mcp.metro.box marks a tool to forward whose name a metro tool of this box has; the box keeps its own tool');
  clashes.add(name);
  return true;
}

function forwardedOf(tools: readonly unknown[]): McpServerTool[] {
  const kept: McpServerTool[] = [];
  for (const tool of tools.filter(marked).flatMap(servedToolOf)) {
    if (kept.length === FORWARD_MAX || keptLocal(tool.name) || kept.some((held) => held.name === tool.name)) continue;
    kept.push(tool);
  }
  return kept;
}

function servedTools(result: unknown): { tools: McpServerTool[]; forwarded: McpServerTool[] } | null {
  const tools: unknown[] = isRecord(result) && Array.isArray(result.tools) ? result.tools : [];
  const named = (name: string): unknown => tools.find((tool) => isRecord(tool) && tool.name === name);
  const picked = FALLBACK.map((fallback) => toolOf(named(fallback.name), fallback));
  if (!picked.every((tool): tool is McpServerTool => tool !== null)) return null;
  const marks = forwardedOf(tools);
  return { tools: [...picked, ...[...SKILL_TOOLS].flatMap((name) => servedToolOf(named(name))), ...marks], forwarded: marks };
}

export const servedTool = (name: string): boolean => current.some((tool) => tool.name === name);

export const forwardedTool = (name: string): McpServerTool | undefined => forwarded.find((tool) => tool.name === name);

export function forwardedGroup(name: string): { group: ToolGroup; destructive?: true } | undefined {
  const tool = forwardedTool(name);
  if (tool === undefined) return undefined;
  if (tool.annotations.readOnlyHint === true) return { group: 'read' };
  return tool.annotations.destructiveHint === true ? { group: 'write', destructive: true } : { group: 'write' };
}

function changed(): void {
  for (const listener of listeners)
    try {
      listener();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'mcp-server: a tool list listener failed');
    }
}

export async function refreshConnectorTools(deps: ServerDeps = {}): Promise<boolean> {
  const answer = await askServer('tools/list', {}, LIST_TIMEOUT_MS, deps);
  const served = answer.ok ? servedTools(answer.result) : null;
  if (served === null) {
    if (!answer.ok && answer.reason !== 'unset') log.debug({ reason: answer.reason }, 'mcp-server: the connector tool list could not be read');
    return false;
  }
  if (JSON.stringify(served.tools) === JSON.stringify(current)) return false;
  current = served.tools;
  forwarded = served.forwarded;
  version += 1;
  log.info({ version, forwarded: forwarded.map((tool) => tool.name) }, 'mcp-server: the connector tools changed, the session is told');
  changed();
  return true;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function watchConnectorTools(everyMs = REFRESH_MS): () => void {
  const tick = (): void => {
    refreshConnectorTools().catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'mcp-server: the connector tool refresh failed');
    });
  };
  if (timer === null) {
    tick();
    timer = setInterval(tick, everyMs);
    timer.unref();
  }
  return () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
}

export const errorResult = (text: string): ConnectorResult => ({ content: [{ type: 'text', text }], isError: true });

function resultOf(name: string, answer: ServerAnswer): ConnectorResult {
  if (answer.ok) {
    if (isRecord(answer.result) && Array.isArray(answer.result.content)) return answer.result as ConnectorResult;
    log.warn({ tool: name }, 'mcp-server: mcp.metro.box answered a tool call without content');
    return errorResult(UNAVAILABLE);
  }
  if (answer.reason === 'unset') return errorResult(NOT_SET_UP);
  if (answer.reason === 'refused') return errorResult(`mcp.metro.box refused the call: ${answer.message}`);
  log.warn({ tool: name, detail: answer.detail }, 'mcp-server: a connector tool call did not reach mcp.metro.box');
  return errorResult(UNAVAILABLE);
}

export async function callConnectorTool(name: string, args: Record<string, unknown>, deps: ServerDeps = {}, meta: Record<string, unknown> | null = null): Promise<ConnectorResult> {
  return resultOf(name, await askServer('tools/call', { name, arguments: args, ...(meta === null ? {} : { _meta: meta }) }, CALL_TIMEOUT_MS, deps));
}
