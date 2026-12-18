import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { NotFoundError } from '../src/api/client.ts';
import { streamTurn, type TurnView } from '../src/api/chat-turns.ts';
import { EventStreamParser, readEventStream, StreamIdleError, StreamUnavailableError, type StreamMessage } from '../src/api/event-stream.ts';
import { installTestAccount } from './account-fixture.js';

const encoder = new TextEncoder();

function streamOf(chunks: string[], hold = false): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!hold) controller.close();
    },
  });
}

const eventStream = (chunks: string[], hold = false): Response => new Response(streamOf(chunks, hold), { headers: { 'content-type': 'text/event-stream' } });

function parseAll(chunks: string[]): StreamMessage[] {
  const parser = new EventStreamParser();
  return chunks.flatMap((chunk) => parser.push(chunk));
}

describe('the event stream parser', () => {
  const whole = 'id: 1\ndata: {"a":1}\n\n: beat\n\nevent: failure\nid: 2\ndata: line one\ndata: line two\n\n';
  const expected: StreamMessage[] = [
    { event: 'message', data: '{"a":1}', id: '1' },
    { event: 'failure', data: 'line one\nline two', id: '2' },
  ];

  test('frames split anywhere, even one character at a time, read the same as the whole text', () => {
    expect(parseAll([whole])).toEqual(expected);
    expect(parseAll([...whole])).toEqual(expected);
    for (let cut = 1; cut < whole.length; cut += 1) expect(parseAll([whole.slice(0, cut), whole.slice(cut)])).toEqual(expected);
  });

  test('CR LF and lone CR end lines too, also when a CR LF is cut between two chunks', () => {
    const crlf = whole.replaceAll('\n', '\r\n');
    expect(parseAll([crlf])).toEqual(expected);
    expect(parseAll(crlf.split(/(?<=\r)/))).toEqual(expected);
    expect(parseAll([whole.replaceAll('\n', '\r')])).toEqual(expected);
    expect(parseAll(['data: x\r', '', '\n', 'data: y\r\n\r\n'])).toEqual([{ event: 'message', data: 'x\ny', id: null }]);
  });

  test('a comment, an empty frame or an unfinished frame dispatches nothing, and the last id carries on', () => {
    expect(parseAll([': open\n\n\n\nid: 7\n\ndata: x\n\ndata: half'])).toEqual([{ event: 'message', data: 'x', id: '7' }]);
    expect(parseAll(['data:no space\n\ndata:  two spaces\n\n'])).toEqual([
      { event: 'message', data: 'no space', id: null },
      { event: 'message', data: ' two spaces', id: null },
    ]);
  });
});

describe('reading an event stream', () => {
  const signal = (): AbortSignal => new AbortController().signal;

  test('each message reaches the reader once the answer is known to be a stream, and a false answer stops reading', async () => {
    const seen: string[] = [];
    let opened = 0;
    await readEventStream(() => Promise.resolve(eventStream(['data: a\n\ndata: b\n\n', 'data: c\n\n'], true)), (message) => {
      seen.push(message.data);
      return message.data !== 'b';
    }, { signal: signal(), idleMs: 1000, onOpen: () => { opened += 1; } });
    expect(seen).toEqual(['a', 'b']);
    expect(opened).toBe(1);
  });

  test('an answer that is not an event stream is refused before anything is read', async () => {
    let opened = 0;
    const json = new Response('{"seq":1}', { headers: { 'content-type': 'application/json' } });
    const read = readEventStream(() => Promise.resolve(json), () => true, { signal: signal(), idleMs: 1000, onOpen: () => { opened += 1; } });
    expect(read).rejects.toBeInstanceOf(StreamUnavailableError);
    await read.catch(() => undefined);
    expect(opened).toBe(0);
  });

  test('a stream that goes quiet past the idle time is dropped as idle, and a stopped page ends quietly', async () => {
    const quiet = readEventStream((bound) => Promise.resolve(new Response(new ReadableStream({ start(controller) { bound.addEventListener('abort', () => { controller.error(new Error('aborted')); }); } }), { headers: { 'content-type': 'text/event-stream' } })), () => true, { signal: signal(), idleMs: 30 });
    expect(quiet).rejects.toBeInstanceOf(StreamIdleError);
    await quiet.catch(() => undefined);
    const stopped = new AbortController();
    stopped.abort();
    let asked = 0;
    await readEventStream(() => {
      asked += 1;
      return Promise.resolve(eventStream([]));
    }, () => true, { signal: stopped.signal, idleMs: 30 });
    expect(asked).toBe(0);
  });
});

describe('the reply stream of a chat', () => {
  const realFetch = globalThis.fetch;
  let answers: Response[] = [];
  let bodies: unknown[] = [];

  beforeEach(() => {
    clearAccount();
    installTestAccount();
    bodies = [];
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const next = answers.shift();
      return next === undefined ? Promise.reject(new Error('no answer left')) : Promise.resolve(next);
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    clearAccount();
  });

  const view = (seq: number, more: string): string => `id: ${String(seq)}\ndata: {"seq":${String(seq)},"delivery":"pending","events":[{"t":"delta","n":0,"d":"${more}"}],"parts":null,"done":false,"state":null,"error":null,"answers":["msg00000001"],"queued":[]}\n\n`;

  test('a reconnect asks for what came after the last id it read, and a failure event is the error the long poll would have answered', async () => {
    const seen: TurnView[] = [];
    let last = Number.MAX_SAFE_INTEGER;
    answers = [eventStream([': open\n\n', view(1, 'a'), view(2, 'b').slice(0, 20), view(2, 'b').slice(20)]), eventStream([view(3, 'c'), 'event: failure\ndata: {"status":404,"error":"The agent has no reply in progress for this message."}\n\n'])];
    const onView = (next: TurnView): boolean => {
      seen.push(next);
      last = next.seq;
      return true;
    };
    await streamTurn('emma.ts.net', 'msg00000001', 'view.ticket', last, new AbortController().signal, { onView });
    const again = streamTurn('emma.ts.net', 'msg00000001', 'view.ticket', last, new AbortController().signal, { onView });
    expect(again).rejects.toBeInstanceOf(NotFoundError);
    await again.catch(() => undefined);
    expect(bodies).toEqual([{ ticket: 'view.ticket', after: Number.MAX_SAFE_INTEGER }, { ticket: 'view.ticket', after: 2 }]);
    expect(seen.map((one) => [one.seq, one.events])).toEqual([[1, [{ t: 'delta', n: 0, d: 'a' }]], [2, [{ t: 'delta', n: 0, d: 'b' }]], [3, [{ t: 'delta', n: 0, d: 'c' }]]]);
  });
});
