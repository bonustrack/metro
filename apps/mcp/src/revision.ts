import type { IncomingHttpHeaders } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { METRO_VERSION } from '@metro-labs/core/version';
import { INVALID_PARAMS, METHOD_NOT_FOUND, RpcError } from './rpc-error.js';

export const MODERN_VERSION = '2026-07-28';
export const LEGACY_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;
const NAMED_BY: ReadonlyMap<unknown, string> = new Map([['tools/call', 'name'], ['prompts/get', 'name'], ['resources/read', 'uri']]);
const ENCODED = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/;

export const SERVER_INFO = { name: 'metro', version: METRO_VERSION };

const metaOf = (message: Record<string, unknown>): Record<string, unknown> => (isRecord(message.params) && isRecord(message.params._meta) ? message.params._meta : {});

const headerOf = (headers: IncomingHttpHeaders, name: string): string | null => {
  const value = headers[name];
  return typeof value === 'string' ? value.trim() : null;
};

export function isModern(message: unknown, headers: IncomingHttpHeaders): message is Record<string, unknown> {
  if (!isRecord(message)) return false;
  return Object.hasOwn(metaOf(message), VERSION_KEY) || headerOf(headers, 'mcp-protocol-version') === MODERN_VERSION;
}

function decoded(value: string | null): string | null {
  const match = value === null ? null : ENCODED.exec(value);
  return match === null ? value : Buffer.from(match[1] ?? '', 'base64').toString('utf8');
}

function sameAsBody(headers: IncomingHttpHeaders, name: string, body: unknown): void {
  const value = decoded(headerOf(headers, name));
  if (value === null) throw new RpcError(HEADER_MISMATCH, `Header mismatch: the ${name} header is missing.`);
  if (value !== body) throw new RpcError(HEADER_MISMATCH, `Header mismatch: the ${name} header does not match the request body.`);
}

export function checkModern(message: Record<string, unknown>, headers: IncomingHttpHeaders): void {
  const meta = metaOf(message);
  const asked = meta[VERSION_KEY];
  if (typeof asked !== 'string') throw new RpcError(INVALID_PARAMS, `Every request of MCP ${MODERN_VERSION} names its version in _meta["${VERSION_KEY}"].`);
  sameAsBody(headers, 'mcp-protocol-version', asked);
  if (asked !== MODERN_VERSION) throw new RpcError(UNSUPPORTED_VERSION, 'Unsupported protocol version', { supported: [MODERN_VERSION, ...LEGACY_VERSIONS], requested: asked });
  if (!isRecord(meta[CAPABILITIES_KEY])) throw new RpcError(INVALID_PARAMS, `Every request of MCP ${MODERN_VERSION} carries _meta["${CAPABILITIES_KEY}"].`);
  sameAsBody(headers, 'mcp-method', message.method);
  const field = NAMED_BY.get(message.method);
  if (field !== undefined) sameAsBody(headers, 'mcp-name', isRecord(message.params) ? message.params[field] : undefined);
}

const BAD_REQUEST: ReadonlySet<number> = new Set([HEADER_MISMATCH, UNSUPPORTED_VERSION]);

export const refusedStatus = (code: number): number => (code === METHOD_NOT_FOUND ? 404 : BAD_REQUEST.has(code) ? 400 : 200);

export const privately = (ttlMs: number, result: Record<string, unknown>): Record<string, unknown> => ({ ...result, ttlMs, cacheScope: 'private' });

export function modernResult(result: unknown): Record<string, unknown> {
  const fields = isRecord(result) ? result : {};
  return { resultType: 'complete', ...fields, _meta: { ...(isRecord(fields._meta) ? fields._meta : {}), [SERVER_INFO_KEY]: SERVER_INFO } };
}
