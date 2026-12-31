import { randomUUID } from 'node:crypto';
import type { MetroEvent } from '@metro-labs/core/events';
import { Line } from '@metro-labs/core/lines';
import { connectorEvent } from '../src/channels/connector-event.ts';
import { metroNotice } from '../src/channels/notice.ts';

export const RUNNER = 'metro-sdk-runner';

export const CONNECTOR_ID = 'conn0000001';

export const msgOn = (line: string, text: string): MetroEvent => metroNotice(line, text);

export function chatEventOn(chatLine: string, text: string, sender = 'user 111'): MetroEvent {
  const target = Line.parseConnectorChat(chatLine);
  if (target === null) throw new Error(`${chatLine} is not a connector chat`);
  return connectorEvent({ id: randomUUID(), eventId: randomUUID(), event: 'message.received', timestamp: new Date().toISOString(), connector: { id: target.connectorId, key: 'telegram', name: 'Telegram' }, data: { text }, sender, senderVerified: true, chat: target.chat }, target.agentId);
}

export const mcpHeaders = (sessionId?: string): Record<string, string> => ({
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-06-18',
  ...(sessionId === undefined ? {} : { 'mcp-session-id': sessionId }),
});

export const postInitialize = (url: string, client = 'probe'): Promise<Response> =>
  fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: client, version: '0.0.0' },
      },
    }),
  });

export async function initSession(url: string, client?: string): Promise<string> {
  const res = await postInitialize(url, client);
  const sessionId = res.headers.get('mcp-session-id');
  await res.body?.cancel();
  if (!sessionId) throw new Error('no session id from initialize');
  return sessionId;
}

export interface GetStream {
  raw: () => string;
  status: number;
  ended: () => boolean;
  stop: () => Promise<void>;
}

export async function openGet(url: string, sessionId: string, lastEventId?: string): Promise<GetStream> {
  const ac = new AbortController();
  const headers: Record<string, string> = {
    accept: 'text/event-stream',
    'mcp-session-id': sessionId,
    'mcp-protocol-version': '2025-06-18',
  };
  if (lastEventId !== undefined) headers['last-event-id'] = lastEventId;
  const res = await fetch(url, { method: 'GET', signal: ac.signal, headers });
  let raw = '';
  let ended = false;
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  const pump = (async () => {
    if (!reader) return;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          ended = true;
          break;
        }
        raw += decoder.decode(value, { stream: true });
      }
    } catch {
      return;
    }
  })();
  return {
    raw: () => raw,
    status: res.status,
    ended: () => ended,
    stop: async () => {
      ac.abort();
      await pump;
    },
  };
}
