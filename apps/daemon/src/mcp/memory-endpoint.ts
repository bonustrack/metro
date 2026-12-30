import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_TOOL, skillUseMeta } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { MEMORY_TOOL, SESSIONS_TOOL } from '@metro-labs/http/mcp-server-protocol';
import { sessionsTool } from '@metro-labs/http/mcp-server-tools';
import { agentMemory } from '../agent-memory/agent-memory.js';
import { errorResult, type ConnectorResult } from '../mcp-server/answers.js';
import { forwardedTool } from '../mcp-server/connector-tools.js';
import { servedMemory } from '../mcp-server/rules.js';
import { callSkillTool } from '../mcp-server/skill-client.js';
import { forwardCall, OLD_MEMORY_TOOL, OLD_MEMORY_TOOLS } from './forward-tools.js';
import { authenticate, runWithIdentity } from './request-identity.js';

export const MEMORY_ENDPOINT = '/mcp/memory';
export const MEMORY_STATE = '/mcp/memory/state';
export const MEMORY_PROMPT = '/mcp/memory/prompt';
const BODY_MAX = 16 * 1024 * 1024;
const GETS: ReadonlySet<string> = new Set([MEMORY_STATE, MEMORY_PROMPT]);

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
}

const ROUTINE_USE = skillUseMeta({ thread: null, by: 'model' });

const textOf = (result: ConnectorResult): string =>
  result.content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n\n');

const structuredOf = (result: ConnectorResult): { structuredContent?: Record<string, unknown> } => (isRecord(result.structuredContent) ? { structuredContent: result.structuredContent } : {});

const answered = (result: ConnectorResult): CallToolResult => ({ content: [{ type: 'text', text: textOf(result) }], ...structuredOf(result), ...(result.isError === true ? { isError: true } : {}) });

function routineCall(name: string, args: Record<string, unknown>): Promise<ConnectorResult> {
  if (name === SKILL_TOOL) return callSkillTool(SKILL_TOOL, args, ROUTINE_USE);
  if ((name === MEMORY_TOOL || name === SESSIONS_TOOL) && forwardedTool(MEMORY_TOOL) !== undefined) return forwardCall(name, args, { thread: null, routine: true });
  return Promise.resolve(errorResult(OLD_MEMORY_TOOLS.has(name) ? OLD_MEMORY_TOOL : `unknown tool: ${name}`));
}

function routineServer(): Server {
  const server = new Server({ name: 'metro', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => {
    const memory = forwardedTool(MEMORY_TOOL);
    return { tools: memory === undefined ? [] : [memory, sessionsTool()] };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => answered(await routineCall(request.params.name, request.params.arguments ?? {})));
  return server;
}

function parsed(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

async function serveMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end('Method Not Allowed: this endpoint answers POST only');
    return;
  }
  const body = parsed(await readBodyBytes(req, BODY_MAX));
  const server = routineServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => {
    server.close().catch((err: unknown) => {
      log.debug({ err: errMsg(err) }, 'memory-endpoint: closing the server failed');
    });
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

async function servePrompt(res: ServerResponse): Promise<void> {
  const served = await servedMemory();
  if (served.ok) {
    json(res, 200, { section: served.section });
    return;
  }
  log.info({ reason: served.reason }, 'memory-endpoint: the session gets no memory section from mcp.metro.box');
  json(res, 503, { error: 'Metro could not read the memory of this agent right now.' });
}

async function serveGet(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET' }).end();
    return;
  }
  if (path === MEMORY_PROMPT) await servePrompt(res);
  else json(res, 200, { moved: agentMemory()?.moved() === true, dir: null });
}

async function serve(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const identity = authenticate(req);
  if (identity === null) {
    res.writeHead(401).end('unauthorized');
    return;
  }
  if (GETS.has(path)) await serveGet(req, res, path);
  else await runWithIdentity(identity, () => serveMcp(req, res));
}

export function handleMemoryEndpoint(req: IncomingMessage, res: ServerResponse): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== MEMORY_ENDPOINT && !GETS.has(path)) return false;
  serve(req, res, path).catch((err: unknown) => {
    if (err instanceof ApiError) {
      if (!res.headersSent) json(res, err.status, { error: err.message });
      return;
    }
    log.warn({ err: errMsg(err) }, 'memory-endpoint: request failed');
    if (!res.headersSent) json(res, 500, { error: 'the memory endpoint failed' });
  });
  return true;
}
