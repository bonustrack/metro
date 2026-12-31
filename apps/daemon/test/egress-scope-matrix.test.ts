/**
 * Every way an inbound event can reach a client, held to ONE invariant. The
 * egress list and the case table are written once and crossed: a new path that
 * forgets the gate fails here the moment it is added to EGRESS.
 *
 * Invariant, for every path and every reader: the reader receives the frame if
 * and only if `eventInScope(readerScope, line)` is true.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { ChannelRelay } from '../src/channels/relay.ts';
import { makeRelay, type Notif } from './relay-fixture.ts';
import { settle } from './wait.ts';
import { BoundedEventStore } from '../src/mcp/event-store.ts';
import { serveStandaloneGet } from '../src/mcp/raw-get-stream.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { publishEvent, type MetroEvent } from '@metro-labs/core/events';
import { eventInScope } from '../src/agents/scope.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { newId } from '@metro-labs/core/ids';
import { Line } from '@metro-labs/core/lines';
import { metroNotice } from '../src/channels/notice.ts';
import { connectorEvent } from '../src/channels/connector-event.ts';

const STREAM = '_GET_stream';

const TONY_EVENT = 'metro://connector/agent000001/conn0000001';
const OTHER_EVENT = 'metro://connector/agent000002/conn0000001';

const TONY_AGENT = 'metro://agent/agent000001';
const OTHER_AGENT = 'metro://agent/agent000002';
const OLD_CHANNEL = 'metro://telegram-bot/agent000001/-100777';

const TONY_CHAT = `${TONY_EVENT}/chat/-100777`;
const OTHER_CHAT = `${OTHER_EVENT}/chat/-100777`;

const TONY_KEY = 'mk_matrix_tony';

interface Reader {
  label: string;
  scope: Set<string>;
  token: string | undefined;
}

const TONY: Reader = { label: 'agent 1', scope: new Set(['agent000001']), token: TONY_KEY };
const NOBODY: Reader = { label: 'no identity', scope: new Set(), token: undefined };

interface Case {
  name: string;
  reader: Reader;
  line: string;
  delivered: boolean;
}

const CASES: Case[] = [
  { name: 'a notice for itself', reader: TONY, line: TONY_AGENT, delivered: true },
  { name: 'a notice for another agent', reader: TONY, line: OTHER_AGENT, delivered: false },
  { name: 'a notice for any agent at all', reader: NOBODY, line: TONY_AGENT, delivered: false },
  { name: 'a line of a removed channel', reader: TONY, line: OLD_CHANNEL, delivered: false },
  { name: 'its own connector event', reader: TONY, line: TONY_EVENT, delivered: true },
  { name: 'a connector event of another agent', reader: TONY, line: OTHER_EVENT, delivered: false },
  { name: 'any connector event at all', reader: NOBODY, line: TONY_EVENT, delivered: false },
  { name: 'a notice for its own connector chat', reader: TONY, line: TONY_CHAT, delivered: true },
  { name: 'a notice for a connector chat of another agent', reader: TONY, line: OTHER_CHAT, delivered: false },
  { name: 'a notice for any connector chat at all', reader: NOBODY, line: TONY_CHAT, delivered: false },
];

let daemon: Daemon | undefined;
let monitorBase = '';

beforeAll(async () => {
  setKeyMap([{ key: TONY_KEY, agentId: 'agent000001' }]);
  daemon = await bootDaemon({}, { monitor: true });
  monitorBase = daemon.base;
});

afterAll(async () => {
  setKeyMap([]);
  if (daemon) await daemon.close();
});

const connectorInbound = (line: string, text: string): MetroEvent =>
  connectorEvent(
    { id: newId(), connector: { id: 'conn0000001', key: 'work-mail', name: 'Work mail' }, event: 'email.received', timestamp: new Date().toISOString(), eventId: randomUUID(), data: { subject: text } },
    Line.parseConnector(line)?.agentId ?? '',
  );

const inbound = (line: string, text: string): MetroEvent => (Line.parseConnector(line) === null ? metroNotice(line, text) : connectorInbound(line, text));

interface Stream {
  attached: boolean;
  scope: Set<string>;
}

function channelSession(stream: Stream): {
  notifs: Notif[];
  channel: ChannelRelay;
} {
  const { relay, notifs } = makeRelay();
  return {
    notifs,
    channel: new ChannelRelay({
      relay,
      log: () => undefined,
      inScope: (l) => stream.attached && eventInScope(stream.scope, l),
    }),
  };
}

async function liveChannel(reader: Reader, line: string, text: string): Promise<boolean> {
  const stream = { attached: reader.token !== undefined, scope: reader.scope };
  const { notifs, channel } = channelSession(stream);
  const stop = channel.start();
  publishEvent(inbound(line, text));
  await settle(40);
  stop();
  return notifs.some((n) => String(n.params.content).includes(text));
}

async function busReplayAfterReconnect(
  reader: Reader,
  line: string,
  text: string,
): Promise<boolean> {
  const stream = { attached: false, scope: reader.scope };
  const { notifs, channel } = channelSession(stream);
  const stop = channel.start();
  publishEvent(inbound(line, text));
  await settle(40);
  stream.attached = reader.token !== undefined;
  channel.replayMissed();
  await settle(40);
  stop();
  return notifs.some((n) => String(n.params.content).includes(text));
}

const fakeGetReq = (lastEventId: string): IncomingMessage => {
  const e = new EventEmitter() as unknown as IncomingMessage;
  (e as { method?: string }).method = 'GET';
  (e as { headers?: Record<string, string> }).headers = {
    accept: 'text/event-stream',
    'mcp-session-id': 's1',
    'last-event-id': lastEventId,
  };
  return e;
};

const notification = (line: string, content: string): JSONRPCMessage =>
  ({
    jsonrpc: '2.0',
    method: 'notifications/claude/channel',
    params: { content, meta: { line } },
  }) as unknown as JSONRPCMessage;

async function sseResume(reader: Reader, line: string, text: string): Promise<boolean> {
  const store = new BoundedEventStore();
  const base = await store.storeEvent(STREAM, notification(TONY_AGENT, 'baseline'));
  await store.storeEvent(STREAM, notification(line, text));

  const out = new PassThrough();
  let body = '';
  out.on('data', (c: Buffer) => {
    body += c.toString('utf8');
  });
  const res = out as unknown as ServerResponse;
  (res as { writeHead: unknown }).writeHead = () => res;
  (res as { flushHeaders?: () => void }).flushHeaders = () => undefined;
  const req = fakeGetReq(base);
  await serveStandaloneGet({
    transport: {
      _webStandardTransport: {
        sessionId: 's1',
        _initialized: true,
        _streamMapping: new Map<string, unknown>(),
      },
    } as never,
    eventStore: store,
    scope: reader.scope,
    req,
    res,
    log: () => undefined,
    registerSink: () => undefined,
  });
  req.emit('close');
  return body.includes(text);
}

async function monitorTail(reader: Reader, line: string, text: string): Promise<boolean> {
  const ac = new AbortController();
  const url =
    reader.token === undefined
      ? `${monitorBase}/api/tail`
      : `${monitorBase}/api/tail?token=${reader.token}`;
  const res = await fetch(url, { signal: ac.signal });
  if (res.status !== 200) {
    ac.abort();
    return false;
  }
  const reader_ = res.body?.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const pump = (async () => {
    if (!reader_) return;
    try {
      for (;;) {
        const { done, value } = await reader_.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
    } catch {
      // aborted on teardown
    }
  })();
  await settle(40);
  publishEvent(inbound(line, text));
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && !buf.includes(text))
    await new Promise((r) => setTimeout(r, 25));
  ac.abort();
  await pump;
  return buf.includes(text);
}

const EGRESS: Record<
  string,
  (reader: Reader, line: string, text: string) => Promise<boolean>
> = {
  'channel live delivery': liveChannel,
  'channel bus replay after reconnect': busReplayAfterReconnect,
  'SSE resumption from Last-Event-ID': sseResume,
  'monitor tail': monitorTail,
};

describe('every egress applies the same scope predicate', () => {
  test('the case table agrees with eventInScope itself', () => {
    for (const c of CASES)
      expect([c.name, eventInScope(c.reader.scope, c.line)]).toEqual([
        c.name,
        c.delivered,
      ]);
  });

  test('the matrix covers every place eventInScope is consulted', () => {
    expect(Object.keys(EGRESS).sort()).toEqual([
      'SSE resumption from Last-Event-ID',
      'channel bus replay after reconnect',
      'channel live delivery',
      'monitor tail',
    ]);
  });

  for (const [path, run] of Object.entries(EGRESS)) {
    for (const c of CASES) {
      const verb = c.delivered ? 'delivered' : 'withheld';
      test(
        `${path}: ${c.reader.label} and ${c.name} -> ${verb}`,
        async () => {
          const text = `probe-${randomUUID()}`;
          expect(await run(c.reader, c.line, text)).toBe(c.delivered);
        },
        15000,
      );
    }
  }
});
