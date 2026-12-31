import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { cameThroughProxy } from '@metro-labs/http/api-http';
import { applyMcpCors, handleMcpPreflight } from '@metro-labs/http/cors';
import { handleModeRequest } from '@metro-labs/http/mode-api';
import { browserSockets, phoneSockets } from '../browser/socket.js';
import { MCP_STATUS_PATH } from '../mcp/diagnostics.js';
import { handleMonitorRequest } from '../monitor/api.js';
import { localPort } from '../server/address.js';
import { terminalCommand } from '../terminal/api.js';
import { attachTerminalSockets } from '../terminal/socket.js';
import { handleSessionApis, type SessionApis } from './session-apis.js';

type McpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export async function startHttpServer(
  apis: SessionApis = {},
  mcp?: McpHandler,
  monitor = false,
): Promise<Server> {
  const port = localPort();
  const server = createServer((req, res) => {
    handleRequest(req, res, apis, mcp, monitor).catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'http: a request failed');
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  const terminal = apis.terminalApi === undefined ? undefined : { command: apis.terminalApi.command ?? terminalCommand };
  const { browsers, phones } = apis.chatApi ?? {};
  const upgrades = [...(browsers ? [browserSockets(browsers)] : []), ...(phones ? [phoneSockets(phones)] : [])];
  if (terminal || upgrades.length > 0) attachTerminalSockets(server, terminal, (...upgrade) => upgrades.some((open) => open(...upgrade)));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    const host = process.env.METRO_HTTP_HOST ?? '127.0.0.1';
    server.listen(port, host, () => {
      log.info({ host, port, mcp: mcp ? '/' : 'off' }, 'http + mcp ready');
      resolve();
    });
  });
  return server;
}

function isMcpPath(req: IncomingMessage): boolean {
  const path = (req.url ?? '').split('?')[0];
  return path === '/' || path === '/mcp' || path === MCP_STATUS_PATH;
}

function handleHealth(req: IncomingMessage, res: ServerResponse, working?: () => boolean): boolean {
  const reqPath = (req.url ?? '').split('?')[0];
  if (reqPath !== '/health' && reqPath !== '/healthz') return false;
  res.writeHead(200, { 'content-type': 'application/json' }).end(
    JSON.stringify({
      status: 'ok',
      version: METRO_VERSION,
      uptime: Math.round(process.uptime()),
      ...(working === undefined || cameThroughProxy(req) ? {} : { working: working() }),
    }),
  );
  return true;
}

function handleEarlyRoutes(req: IncomingMessage, res: ServerResponse, apis: SessionApis): boolean {
  if (handleHealth(req, res, apis.updateApi?.busy)) return true;
  if (apis.gateway?.(req, res) === true) return true;
  if (apis.mode !== undefined && handleModeRequest(req, res, apis.mode)) return true;
  if (apis.agentEndpoints?.(req, res) === true) return true;
  return handleSessionApis(req, res, apis);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  apis: SessionApis,
  mcp: McpHandler | undefined,
  monitor: boolean,
): Promise<void> {
  if (handleEarlyRoutes(req, res, apis)) return;
  if (monitor && handleMonitorRequest(req, res)) return;
  if (mcp && isMcpPath(req)) {
    applyMcpCors(req, res);
    if (handleMcpPreflight(req, res)) return;
    await mcp(req, res);
    return;
  }
  res.writeHead(404).end();
}
