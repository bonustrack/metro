import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { BOX_SKILLS_HEADER, BOX_VERSION_HEADER, BUILTIN_SKILLS_SIGNAL } from '@metro-labs/http/mcp-server-protocol';
import { tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import type { McpDeps } from './deps.js';
import { parsedJson, sendBody } from './json.js';
import { resourceMetadataUrl } from './oauth/routes.js';
import { checkModern, isModern, refusedStatus } from './revision.js';
import { RpcError } from './rpc-error.js';
import { answerMessage, failure, wantedBy, type BoxSignals } from './rpc.js';
import { bearerToken, type Caller } from './token.js';

export const MCP_BODY_MAX = 4 * 1024 * 1024;
const EARLY_BODY_MAX = 64 * 1024;
const BATCH_MAX = 50;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,64}$/;
const PATHS = new Set(['/', '/mcp']);

type Body = Record<string, unknown> | Record<string, unknown>[];

function unauthorized(req: IncomingMessage, res: ServerResponse, deps: McpDeps): void {
  const metadata = resourceMetadataUrl(deps.oauth.issuer, (req.url ?? '').split('?')[0] ?? '');
  sendBody(res, 401, { error: 'Sign in with Metro, or send an access key from metro.box (an agent\'s page or Your access) or the MCP token of its Metro (Authorization: Bearer mcp_...). A revoked key no longer works.' }, { 'www-authenticate': `Bearer resource_metadata="${metadata}", scope="connectors"` });
}

const headerOf = (req: IncomingMessage, name: string): string => {
  const value = req.headers[name];
  return typeof value === 'string' ? value.trim() : '';
};

function boxSignals(req: IncomingMessage): BoxSignals {
  const version = headerOf(req, BOX_VERSION_HEADER);
  return { version: VERSION_RE.test(version) ? version : null, builtins: headerOf(req, BOX_SKILLS_HEADER) === BUILTIN_SKILLS_SIGNAL };
}

const initializes = (messages: unknown[]): boolean => messages.some((message) => isRecord(message) && message.method === 'initialize');

const rpcFailure = (code: number, message: string): Record<string, unknown> => failure(null, { code, message });

const idOf = (message: Record<string, unknown>): string | number | null => (typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null);

const codeOf = (reply: Record<string, unknown>): number => (isRecord(reply.error) ? Number(reply.error.code) : 0);

async function answerModern(req: IncomingMessage, res: ServerResponse, deps: McpDeps, caller: Caller, message: Record<string, unknown>): Promise<void> {
  try {
    checkModern(message, req.headers);
  } catch (err) {
    if (!(err instanceof RpcError)) throw err;
    sendBody(res, 400, failure(idOf(message), err));
    return;
  }
  const reply = await answerMessage({ deps, identity: caller.identity, held: caller.held, box: boxSignals(req), modern: true }, message);
  if (reply === null) {
    res.writeHead(202).end();
    return;
  }
  sendBody(res, refusedStatus(codeOf(reply)), reply);
}

async function answer(req: IncomingMessage, res: ServerResponse, deps: McpDeps, caller: Caller, body: unknown): Promise<void> {
  if (body === undefined) {
    sendBody(res, 400, rpcFailure(-32700, 'Parse error'));
    return;
  }
  if (isModern(body, req.headers)) {
    await answerModern(req, res, deps, caller, body);
    return;
  }
  const batch = Array.isArray(body);
  const messages: unknown[] = batch ? body : [body];
  if (messages.length === 0 || messages.length > BATCH_MAX) {
    sendBody(res, 400, rpcFailure(-32600, `A batch carries 1 to ${String(BATCH_MAX)} messages`));
    return;
  }
  const box = boxSignals(req);
  const replies = (await Promise.all(messages.map((message) => answerMessage({ deps, identity: caller.identity, held: caller.held, box, modern: false }, message)))).filter((reply): reply is Record<string, unknown> => reply !== null);
  const headers: Record<string, string> = initializes(messages) ? { 'mcp-session-id': randomBytes(16).toString('base64url') } : {};
  if (replies.length === 0) {
    res.writeHead(202, headers).end();
    return;
  }
  const reply: Body = batch ? replies : (replies[0] ?? {});
  sendBody(res, 200, reply, headers);
}

type BodyRead = { bytes: Buffer } | { error: unknown };

async function bodyRead(req: IncomingMessage): Promise<BodyRead> {
  try {
    return { bytes: await readBodyBytes(req, MCP_BODY_MAX) };
  } catch (error) {
    return { error };
  }
}

const declaredSmall = (req: IncomingMessage): boolean => {
  const length = Number(req.headers['content-length']);
  return Number.isInteger(length) && length <= EARLY_BODY_MAX;
};

const bodyOf = (read: BodyRead | null): unknown => (read !== null && 'bytes' in read ? parsedJson(read.bytes.toString('utf8')) : undefined);

async function serve(req: IncomingMessage, res: ServerResponse, deps: McpDeps): Promise<void> {
  const token = bearerToken(req.headers.authorization);
  if (token === null) {
    unauthorized(req, res, deps);
    return;
  }
  const early = declaredSmall(req) ? await bodyRead(req) : null;
  const body = bodyOf(early);
  const caller = await deps.tokens.callerOf(tokenHashOf(token), wantedBy(body));
  if (caller === null) {
    unauthorized(req, res, deps);
    return;
  }
  const read = early ?? (await bodyRead(req));
  if ('error' in read) throw read.error;
  await answer(req, res, deps, caller, early === null ? parsedJson(read.bytes.toString('utf8')) : body);
}

export function handleMcpRequest(req: IncomingMessage, res: ServerResponse, deps: McpDeps): boolean {
  if (!PATHS.has((req.url ?? '').split('?')[0] ?? '')) return false;
  if (req.method !== 'POST') {
    sendBody(res, 405, { error: 'This MCP endpoint answers POST only, with JSON.' }, { allow: 'POST' });
    return true;
  }
  serve(req, res, deps).catch((err: unknown) => {
    if (err instanceof ApiError) {
      sendBody(res, err.status, { error: err.message });
      return;
    }
    log.warn({ err: errMsg(err) }, 'mcp: request failed');
    sendBody(res, 500, { error: 'mcp.metro.box could not answer. Try again.' });
  });
  return true;
}
