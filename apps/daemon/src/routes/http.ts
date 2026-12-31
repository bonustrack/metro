import { cameThroughProxy } from '@metro-labs/http/api-http';
import { handleSessionApis, type SessionApis } from './session-apis.js';
import { handleThreemaCallback } from './threema-callback.js';
import { BodyTooLargeError, readBody, WEBHOOK_BODY_MAX } from './body.js';

export { BodyTooLargeError, readBody } from './body.js';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { Line } from '@metro-labs/core/lines';
import { MCP_STATUS_PATH } from '../mcp/diagnostics.js';
import { capSize } from '../channels/pending.js';
import { errMsg, log } from '@metro-labs/core/log';
import {
  classifyEvent,
  formatDisplay,
  mintId,
  publishEvent,
  userSelf,
  type MetroEvent,
} from '@metro-labs/core/events';
import type { TrainEvent } from '@metro-labs/core/trains/protocol';
import { agentForLine, agentIdForLine, lineReceives } from '../agents/map.js';
import type { Endpoint } from '@metro-labs/core/endpoints';
import { findEndpointByWebhookId, listEndpoints, tokenMatches } from '../stations/webhook-endpoints.js';
import { attachmentEventUrl, handleAttachRequest, webhookPort } from '../files/attach-serve.js';
import { webhookEntry } from '@metro-labs/webhook';
import { browserSockets } from '../browser/socket.js';
import { attachTerminalSockets } from '../terminal/socket.js';
import { terminalCommand } from '../terminal/api.js';
import { handleModeRequest } from '@metro-labs/http/mode-api';
import { handleUploadRequest } from '../files/upload-api.js';
import {
  handleMonitorRequest,
} from '../monitor/api.js';
import { applyMcpCors, handleMcpPreflight } from '@metro-labs/http/cors';
import { METRO_VERSION } from '@metro-labs/core/version';

const LRU_CAP = 2_000;

function dedupKey(
  e: Pick<MetroEvent, 'station' | 'line' | 'messageId'>,
): string | null {
  if (!e.messageId) return null;
  return `${e.station} ${e.line} ${e.messageId}`;
}

export interface DedupSeq {
  admit(entry: MetroEvent): number | null;
}

export function makeDedupSeq(): DedupSeq {
  const seen = new Set<string>();
  const seqByLine = new Map<string, number>();

  log.info('dedup+seq: live-from-boot (no persisted seed)');

  const isInbound = (e: MetroEvent): boolean => !Line.isLocal(e.from);

  return {
    admit(entry: MetroEvent): number | null {
      const key = dedupKey(entry);
      if (key && isInbound(entry)) {
        if (seen.has(key)) {
          log.debug(
            {
              station: entry.station,
              line: entry.line,
              messageId: entry.messageId,
            },
            'dedup: dropped duplicate inbound message',
          );
          return null;
        }
        seen.add(key);
        capSize(seen, LRU_CAP);
      }
      const next = (seqByLine.get(entry.line) ?? 0) + 1;
      seqByLine.set(entry.line, next);
      capSize(seqByLine, LRU_CAP);
      return next;
    },
  };
}

function withAttachmentUrl(entry: MetroEvent): MetroEvent {
  const payload = entry.payload;
  if (!payload || typeof payload !== 'object') return entry;
  const agentId = agentIdForLine(entry.line);
  if (agentId === undefined) return entry;
  const url = attachmentEventUrl(payload as Record<string, unknown>, agentId);
  if (!url) return entry;
  return { ...entry, payload: { ...payload, url } };
}

type Emit = (entry: MetroEvent) => void;

export function makeEmit(dedupSeq?: DedupSeq): Emit {
  const tracker = dedupSeq ?? makeDedupSeq();
  return function emit(entry: MetroEvent): void {
    if (!lineReceives(entry.line)) {
      log.debug({ line: entry.line }, 'emit: dropped, this channel does not receive messages');
      return;
    }
    const seq = tracker.admit(entry);
    if (seq === null) return;
    const enriched: MetroEvent = withAttachmentUrl({
      ...entry,
      seq,
      agent: entry.agent ?? agentForLine(entry.line),
      display: entry.display ?? formatDisplay(entry),
      event: entry.event ?? classifyEvent(entry),
    });
    log.info({ station: enriched.station, account: Line.parse(enriched.line)?.path[0], event: enriched.id, kind: enriched.event?.type }, 'event: received');
    publishEvent(enriched);
  };
}

function eventText(env: TrainEvent): string | undefined {
  if (env.text !== undefined) return env.text;
  return env.emoji ? `[react ${env.emoji}]` : undefined;
}

function addressingFacts(
  env: TrainEvent,
  isPrivate: boolean,
): Pick<MetroEvent, 'isPrivate' | 'mentionsSelf' | 'replyToSelf' | 'senderVerified'> {
  return {
    ...(isPrivate ? { isPrivate: true } : {}),
    ...(env.mentions_self === true ? { mentionsSelf: true } : {}),
    ...(env.reply_to_self === true ? { replyToSelf: true } : {}),
    ...(typeof env.sender_verified === 'boolean' ? { senderVerified: env.sender_verified } : {}),
  };
}

export function trainEventToMetroEvent(
  env: TrainEvent,
  trainName: string,
): MetroEvent | null {
  const line = env.line;
  if (typeof line !== 'string') {
    log.warn({ train: trainName }, 'train: dropped event without `line`');
    return null;
  }
  if (Line.isConnector(line)) {
    log.warn({ train: trainName }, 'train: dropped an event on a connector line, which only mcp.metro.box may speak for');
    return null;
  }
  const station = env.station ?? Line.station(line) ?? trainName;
  const isPrivate = env.is_private === true;
  const text = eventText(env);
  return {
    event: env.event,
    agent: agentForLine(line),
    id: env.id ?? mintId(),
    ts: env.ts ?? new Date().toISOString(),
    station,
    line: line as MetroEvent['line'],
    lineName: env.line_name,
    from: (env.from ?? `metro://${station}`) as MetroEvent['from'],
    fromName: env.from_name,
    fromDisplayName: env.from_display_name,
    to: (env.to ?? (isPrivate ? userSelf() : line)) as MetroEvent['to'],
    text,
    messageId: env.message_id,
    replyTo: env.reply_to,
    ...addressingFacts(env, isPrivate),
    payload: env.payload,
  };
}

type McpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export async function startWebhookServer(
  emit: Emit,
  apis: SessionApis = {},
  mcp?: McpHandler,
  monitor = false,
): Promise<Server> {
  const port = webhookPort();
  const server = createServer((req, res) => {
    handleRequest(req, res, emit, apis, mcp, monitor).catch(
      (err: unknown) => {
      log.warn({ err: errMsg(err) }, 'webhook handler error');
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  const terminal = apis.terminalApi === undefined ? undefined : { command: apis.terminalApi.command ?? terminalCommand };
  const browsers = apis.chatApi?.browsers;
  if (terminal || browsers) attachTerminalSockets(server, terminal, browsers && browserSockets(browsers));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    const host = process.env.METRO_HTTP_HOST ?? '127.0.0.1';
    server.listen(port, host, () => {
      log.info(
        {
          host,
          port,
          endpoints: listEndpoints().length,
          mcp: mcp ? '/' : 'off',
        },
        'webhook + mcp ready',
      );
      resolve();
    });
  });
  return server;
}

function isMcpPath(req: IncomingMessage): boolean {
  const path = (req.url ?? '').split('?')[0];
  return path === '/' || path === '/mcp' || path === MCP_STATUS_PATH;
}

function flatHeaders(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries(
    Object.entries(req.headers).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.join(',') : (v ?? ''),
    ]),
  );
}

function parseBody(raw: Buffer): unknown {
  const text = raw.toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function handleWebhookPost(
  req: IncomingMessage,
  res: ServerResponse,
  emit: Emit,
  endpointId: string,
  endpoint: Endpoint,
): Promise<void> {
  let raw: Buffer;
  try {
    raw = await readBody(req, WEBHOOK_BODY_MAX);
  } catch (err) {
    if (!(err instanceof BodyTooLargeError)) throw err;
    log.warn({ endpoint: endpointId, limit: err.limit }, 'webhook body too large — rejecting');
    res.writeHead(413).end('payload too large');
    return;
  }
  const body = parseBody(raw);
  emit(
    webhookEntry(
      endpoint,
      flatHeaders(req),
      body,
      req.method ?? 'POST',
      hookPath(endpointId),
    ),
  );
  res.writeHead(200).end('ok');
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

const HOOK_PATH =
  /^\/api\/webhooks\/([0-9]{17,20})\/([A-Za-z0-9_-]{32,128})$/;

const HOOK_PREFIX = '/api/webhooks/';

const hookPath = (webhookId: string): string => `${HOOK_PREFIX}${webhookId}`;

function hookTarget(
  path: string,
): { id: string; endpoint: Endpoint } | null {
  const m = HOOK_PATH.exec(path);
  const webhookId = m?.[1];
  const token = m?.[2];
  if (webhookId === undefined || token === undefined) return null;
  const endpoint = findEndpointByWebhookId(webhookId);
  if (!endpoint?.secret || !tokenMatches(endpoint.secret, token)) return null;
  return { id: webhookId, endpoint };
}

async function handleWebhookRoute(
  req: IncomingMessage,
  res: ServerResponse,
  emit: Emit,
): Promise<boolean> {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!path.startsWith(HOOK_PREFIX)) return false;
  const target = hookTarget(path);
  if (target === null) {
    res.writeHead(404).end();
    return true;
  }
  if (req.method === 'GET') {
    res.writeHead(200).end(`metro webhook ${target.id} ready\n`);
    return true;
  }
  if (req.method !== 'POST') {
    res.writeHead(405).end();
    return true;
  }
  await handleWebhookPost(req, res, emit, target.id, target.endpoint);
  return true;
}

function handleEarlyRoutes(req: IncomingMessage, res: ServerResponse, apis: SessionApis): boolean {
  if (handleHealth(req, res, apis.updateApi?.busy)) return true;
  if (apis.gateway?.(req, res) === true) return true;
  if (apis.mode !== undefined && handleModeRequest(req, res, apis.mode)) return true;
  if (apis.agentEndpoints?.(req, res) === true) return true;
  return handleSessionApis(req, res, apis);
}

async function handlePreMcpRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  emit: Emit,
  apis: SessionApis,
  monitor = false,
): Promise<boolean> {
  if (handleEarlyRoutes(req, res, apis)) return true;
  if (handleUploadRequest(req, res)) return true;
  if (handleAttachRequest(req, res)) return true;
  if (await handleWebhookRoute(req, res, emit)) return true;
  if (await handleThreemaCallback(req, res)) return true;
  return monitor && handleMonitorRequest(req, res);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  emit: Emit,
  apis: SessionApis = {},
  mcp?: McpHandler,
  monitor = false,
): Promise<void> {
  if (await handlePreMcpRoutes(req, res, emit, apis, monitor)) return;
  if (mcp && isMcpPath(req)) {
    applyMcpCors(req, res);
    if (handleMcpPreflight(req, res)) return;
    await mcp(req, res);
    return;
  }
  res.writeHead(404).end();
}
