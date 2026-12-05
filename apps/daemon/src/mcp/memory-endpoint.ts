import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_TOOL, skillUseMeta } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { agentMemory } from '../agent-memory/agent-memory.js';
import { callConnectorTool, type ConnectorResult } from '../mcp-server/connector-tools.js';
import { errResult } from './ctx.js';
import { callMemoryTool, MEMORY_TOOLS, memoryToolsListed } from './memory-tools.js';
import { authenticate, runWithIdentity } from './request-identity.js';
import { memoryTools } from './tool-catalog.js';

export const MEMORY_ENDPOINT = '/mcp/memory';
export const MEMORY_STATE = '/mcp/memory/state';
const BODY_MAX = 16 * 1024 * 1024;

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
}

const ROUTINE_USE = skillUseMeta({ thread: null, by: 'model' });

const textOf = (result: ConnectorResult): string =>
  result.content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n\n');

async function routineSkill(args: Record<string, unknown>): Promise<CallToolResult> {
  const result = await callConnectorTool(SKILL_TOOL, args, {}, ROUTINE_USE);
  return { content: [{ type: 'text', text: textOf(result) }], ...(result.isError === true ? { isError: true } : {}) };
}

function routineServer(): Server {
  const server = new Server({ name: 'metro', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: memoryToolsListed() ? memoryTools() : [] }));
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const name = request.params.name;
    if (name === SKILL_TOOL) return routineSkill(request.params.arguments ?? {});
    const result = MEMORY_TOOLS.has(name) ? await callMemoryTool(name, request.params.arguments ?? {}, 'routine') : errResult(`unknown tool: ${name}`);
    return { content: result.content, ...(result.isError === true ? { isError: true } : {}) };
  });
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

async function serve(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const identity = authenticate(req);
  if (identity === null) {
    res.writeHead(401).end('unauthorized');
    return;
  }
  if (path === MEMORY_STATE) {
    if (req.method !== 'GET') {
      res.writeHead(405, { allow: 'GET' }).end();
      return;
    }
    const memory = agentMemory();
    json(res, 200, { moved: memory?.moved() === true, dir: memory?.copyDir() ?? null });
    return;
  }
  await runWithIdentity(identity, () => serveMcp(req, res));
}

export function handleMemoryEndpoint(req: IncomingMessage, res: ServerResponse): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== MEMORY_ENDPOINT && path !== MEMORY_STATE) return false;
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
