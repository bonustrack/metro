import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GetStreamDiagnostic } from './raw-get-stream.js';

export const MCP_STATUS_PATH = '/mcp/status';

export const diagnosticTag = (value: string): string =>
  createHash('sha256').update(value).digest('hex').slice(0, 16);

export interface SessionDiagnostic {
  tag: string;
  openedAt: string;
  transportInitialized: boolean;
  clientInitializedAt: string | null;
  client: { kind: 'claude-code' | 'metro-sdk-runner' | 'other'; tag: string } | null;
  subscribed: boolean;
  streamAttached: boolean;
  lastStreamAttachedAt: string | null;
  lastStreamDetachedAt: string | null;
  stream: GetStreamDiagnostic | null;
}

export interface SlotDiagnostic {
  started: boolean;
  liveEvents: boolean;
  current: SessionDiagnostic | null;
  replacements: { at: string; reason: 'initialize' | 'adopt'; tag: string; previous: SessionDiagnostic | null }[];
}

interface DiagnosticSlot {
  diagnostics: (scope: Set<string>) => SlotDiagnostic;
}

export interface IncomingDiagnostic extends SlotDiagnostic {
  version: 1;
  observedAt: string;
}

export function clientDiagnostic(client: { name: string; version: string } | undefined): SessionDiagnostic['client'] {
  if (client === undefined) return null;
  const kind = client.name === 'claude-code' || client.name === 'metro-sdk-runner' ? client.name : 'other';
  return { kind, tag: diagnosticTag(JSON.stringify([client.name, client.version])) };
}

export const incomingDiagnostic = (slot: DiagnosticSlot, scope: Set<string>): IncomingDiagnostic => ({ version: 1, observedAt: new Date().toISOString(), ...slot.diagnostics(scope) });

export function handleIncomingDiagnostic(req: IncomingMessage, res: ServerResponse, slot: DiagnosticSlot, scope: Set<string>): boolean {
  if ((req.url ?? '').split('?')[0] !== MCP_STATUS_PATH) return false;
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET' }).end();
    return true;
  }
  const body = JSON.stringify(incomingDiagnostic(slot, scope));
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
  return true;
}
