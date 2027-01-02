import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { INLINE_IMAGE_TYPES } from '@metro-labs/core/chat';
import { FILE_NAME_HEADER, FILE_TYPE_HEADER } from '@metro-labs/core/chat-upload';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, sendJson } from '@metro-labs/http/api-http';
import { CHAT_TICKET_HEADER, type ChatTicket } from '@metro-labs/http/chat-ticket';
import { createReadStream } from '../agent-user/agent-fs.js';
import type { ChatApiDeps } from './api.js';
import { ephemeralFileOf } from './ephemeral.js';
import type { StoredFile } from './files.js';

const PREFIX = '/api/chat/files/';
const FILE = /^\/api\/chat\/files\/([A-Za-z0-9_-]{11})\/([A-Za-z0-9_-]{11})$/;

const notFound = (): ApiError => new ApiError('No such file.', 404);

const ticketOf = (req: IncomingMessage): string | undefined => {
  const value = req.headers[CHAT_TICKET_HEADER];
  return typeof value === 'string' ? value : undefined;
};

const fileCors = (req: IncomingMessage): Record<string, string> => ({
  ...cors(req),
  'access-control-allow-headers': 'Authorization, Content-Type, X-Metro-Chat-Ticket, X-Metro-File-Name, X-Metro-File-Type',
  'access-control-expose-headers': 'Content-Disposition, Content-Length',
});

function declaredLength(req: IncomingMessage): number | null {
  const raw = req.headers['content-length'];
  const n = Number(raw);
  return raw === undefined || !Number.isInteger(n) || n < 0 ? null : n;
}

const headerOf = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
};

function dropIfClosed(deps: ChatApiDeps, chat: string): void {
  try {
    deps.turns.privateSeen(chat);
  } catch (err) {
    deps.files.removeEphemeral(chat);
    throw err;
  }
}

async function upload(req: IncomingMessage, deps: ChatApiDeps, message: string, id: string): Promise<{ file: string; size: number }> {
  const declared = declaredLength(req);
  const caller = await deps.gate.caller(req);
  const { ticket, file } = await deps.gate.fileOf(ticketOf(req), caller, message, id, () => ephemeralFileOf(id, headerOf(req, FILE_NAME_HEADER), headerOf(req, FILE_TYPE_HEADER), declared));
  if (deps.turns.chatOf(message) !== null) throw new ApiError('This message was already sent to the agent.', 409);
  if (declared !== null && declared !== file.size) throw new ApiError('This file is not the size metro.box said it would be.', 400);
  const ephemeral = ticket.act === 'ephemeral';
  if (ephemeral) deps.turns.privateSeen(ticket.chat);
  await deps.files.receive(ticket.chat, message, file, req, ephemeral);
  if (ephemeral) dropIfClosed(deps, ticket.chat);
  if (!ephemeral) log.info({ chat: ticket.chat, message, bytes: file.size }, 'chat: a file reached the agent');
  return { file: id, size: file.size };
}

const encoded = (name: string): string => encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const FILE_KEPT = 'private, max-age=300';
const PREVIEW_KEPT = 'private, max-age=86400, immutable';

function fileHeaders(req: IncomingMessage, file: StoredFile, kept: string): Record<string, string> {
  const inline = INLINE_IMAGE_TYPES.has(file.type);
  return {
    ...fileCors(req),
    'content-type': inline ? file.type : 'application/octet-stream',
    'content-disposition': inline ? 'inline' : `attachment; filename*=UTF-8''${encoded(file.name)}`,
    'content-length': String(file.size),
    'x-content-type-options': 'nosniff',
    'cache-control': kept,
  };
}

async function readerOf(req: IncomingMessage, deps: ChatApiDeps, chat: string, id: string): Promise<ChatTicket | null> {
  if (req.headers.authorization === undefined && (await deps.gate.lends(ticketOf(req), chat, id))) return null;
  return deps.gate.read(ticketOf(req), await deps.gate.caller(req));
}

async function fileFor(deps: ChatApiDeps, ticket: ChatTicket | null, chat: string, id: string): Promise<StoredFile | null> {
  if (ticket === null) return deps.files.find(chat, id);
  if (ticket.chat !== chat) return null;
  if (ticket.act === 'ephemeral') return deps.files.find(chat, id, true);
  return deps.files.find(chat, id) ?? (await deps.pulls?.get(chat, id)) ?? null;
}

const wantsPreview = (req: IncomingMessage): boolean => new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('size') === 'preview';

async function serve(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps, chat: string, id: string): Promise<void> {
  const ticket = await readerOf(req, deps, chat, id);
  const ephemeral = ticket?.act === 'ephemeral';
  const file = await fileFor(deps, ticket, chat, id);
  if (file === null) throw notFound();
  const preview = wantsPreview(req) ? await deps.files.preview(file, id, ephemeral) : null;
  res.writeHead(200, fileHeaders(req, preview ?? file, ephemeral ? 'no-store' : preview === null ? FILE_KEPT : PREVIEW_KEPT));
  await pipeline(createReadStream((preview ?? file).path), res);
}

function closeIfBodyUnread(req: IncomingMessage, res: ServerResponse): void {
  if (req.readableEnded) return;
  const drop = (): void => {
    req.socket?.destroy();
  };
  if (res.writableFinished) drop();
  else res.once('finish', drop);
}

function failed(req: IncomingMessage, res: ServerResponse, err: unknown): void {
  if (res.headersSent) {
    log.warn({ status: res.statusCode }, 'chat: a file could not be sent to the page');
    res.destroy();
    return;
  }
  apiFailure(req, res, err, 'chat files');
  closeIfBodyUnread(req, res);
}

function work(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps, a: string, b: string): Promise<void> {
  if (req.method === 'PUT') return upload(req, deps, a, b).then((result) => { sendJson(req, res, 200, result); });
  return serve(req, res, deps, a, b);
}

export function handleChatFileRequest(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!path.startsWith(PREFIX)) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, fileCors(req)).end();
    return true;
  }
  const [, a, b] = FILE.exec(path) ?? [];
  if (a === undefined || b === undefined) failed(req, res, notFound());
  else if (req.method !== 'PUT' && req.method !== 'GET') failed(req, res, new ApiError('method not allowed', 405));
  else work(req, res, deps, a, b).catch((err: unknown) => { failed(req, res, err); });
  return true;
}
