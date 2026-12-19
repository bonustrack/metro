import { describe, expect, test } from 'bun:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PARTS_MAX, chatPartOf, type TurnEvent } from '@metro-labs/core/chat';
import { ChatParts } from '../src/chat-parts.ts';
import { Reply } from '../src/chat-reply.ts';

const INTERRUPTED = 'This part of the response was interrupted before it finished.';
const main = { parent_tool_use_id: null, uuid: 'u', session_id: 's' };
const stream = (event: Record<string, unknown>, parent: string | null = null): SDKMessage => ({ type: 'stream_event', event, ...main, parent_tool_use_id: parent }) as never;
const assistant = (id: string, content: unknown[], parent: string | null = null): SDKMessage => ({ type: 'assistant', message: { id, content }, ...main, parent_tool_use_id: parent }) as never;
const start = (index: number, block: Record<string, unknown>, parent: string | null = null): SDKMessage => stream({ type: 'content_block_start', index, content_block: block }, parent);
const thinking = (index: number, text: string, parent: string | null = null): SDKMessage => stream({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: text } }, parent);
const stop = (index: number): SDKMessage => stream({ type: 'content_block_stop', index });

function collect(): { parts: ChatParts; events: TurnEvent[] } {
  const events: TurnEvent[] = [];
  return { parts: new ChatParts((event) => events.push(event)), events };
}

const deltas = (events: TurnEvent[]): string[] => events.flatMap((event) => (event.t === 'delta' ? [event.d] : []));

describe("the main thread's thinking notes become quiet text parts of the reply", () => {
  test('a streamed note is one note part that grows by deltas, before the tool it introduces, and it is not speech', () => {
    const { parts, events } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
    parts.take(start(0, { type: 'thinking', thinking: '', signature: '' }));
    parts.take(thinking(0, 'Found the issue, '));
    parts.take(thinking(0, 'now checking the labels.'));
    parts.take(stream({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }));
    parts.take(stop(0));
    parts.take(start(1, { type: 'tool_use', id: 'tool_1', name: 'Bash' }));
    parts.take(assistant('m1', [{ type: 'thinking', thinking: 'Found the issue, now checking the labels.', signature: 'sig' }]));
    parts.take(assistant('m1', [{ type: 'tool_use', id: 'tool_1', name: 'Bash', input: { command: 'ls' } }]));
    expect(parts.parts).toEqual([
      { type: 'text', text: 'Found the issue, now checking the labels.', note: true },
      { type: 'tool', id: 'tool_1', name: 'Bash', input: '{"command":"ls"}', result: null, ok: null },
    ]);
    expect(events[0]).toEqual({ t: 'part', n: 0, part: { type: 'text', text: '', note: true } });
    expect(deltas(events)).toEqual(['Found the issue, ', 'now checking the labels.']);
    expect(JSON.stringify(events)).not.toContain('sig');
    expect(parts.spoken).toBe(0);
    expect(parts.parts.map((part) => chatPartOf(part))).toEqual(parts.parts);
  });

  test('an empty thinking block and a redacted one make no part, and the text after them keeps its own index', () => {
    const { parts } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
    parts.take(start(0, { type: 'thinking', thinking: '' }));
    parts.take(thinking(0, ''));
    parts.take(thinking(0, '  \n'));
    parts.take(stop(0));
    parts.take(start(1, { type: 'redacted_thinking', data: 'x' }));
    parts.take(stop(1));
    parts.take(start(2, { type: 'text', text: '' }));
    parts.take(stream({ type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'Done.' } }));
    parts.take(thinking(2, 'not a note'));
    parts.close();
    expect(parts.parts).toEqual([{ type: 'text', text: 'Done.' }]);
    expect(parts.spoken).toBe(1);
  });

  test('the interrupted marker is never shown, streamed or not, while a note that only starts like it is shown in full', () => {
    const { parts } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
    parts.take(start(0, { type: 'thinking', thinking: '' }));
    for (const piece of INTERRUPTED.match(/.{1,9}/g) ?? []) parts.take(thinking(0, piece));
    parts.take(stop(0));
    parts.take(start(1, { type: 'thinking', thinking: '' }));
    parts.take(thinking(1, 'This part '));
    parts.take(thinking(1, 'of the code reads the file.'));
    parts.take(stop(1));
    parts.take(assistant('m2', [{ type: 'thinking', thinking: INTERRUPTED }]));
    expect(parts.parts).toEqual([{ type: 'text', text: 'This part of the code reads the file.', note: true }]);
  });

  test('a message that was not streamed adds a note for each thinking block with words, in order', () => {
    const { parts } = collect();
    parts.take(assistant('m1', [
      { type: 'thinking', thinking: '' },
      { type: 'thinking', thinking: 'Looking up the issue first.' },
      { type: 'redacted_thinking', data: 'x' },
      { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a' } },
      { type: 'text', text: 'Here it is.' },
    ]));
    expect(parts.parts).toEqual([
      { type: 'text', text: 'Looking up the issue first.', note: true },
      { type: 'tool', id: 't1', name: 'Read', input: '{"file_path":"/a"}', result: null, ok: null },
      { type: 'text', text: 'Here it is.' },
    ]);
    expect(parts.spoken).toBe(1);
  });

  test("a worker's thinking never enters the reply", () => {
    const { parts, events } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'w1' } }, 'agent_1'));
    parts.take(start(0, { type: 'thinking', thinking: '' }, 'agent_1'));
    parts.take(thinking(0, 'worker thoughts', 'agent_1'));
    parts.take(assistant('w2', [{ type: 'thinking', thinking: 'more worker thoughts' }], 'agent_1'));
    parts.close();
    expect(parts.parts).toEqual([]);
    expect(events).toEqual([]);
  });

  test('notes stop before the last 100 parts, so the tools and the answer keep their room', () => {
    const { parts } = collect();
    const tools = Array.from({ length: CHAT_PARTS_MAX - 100 }, (_, i) => ({ type: 'tool_use', id: `t${String(i)}`, name: 'Bash', input: {} }));
    parts.take(assistant('m1', [...tools, { type: 'thinking', thinking: 'One more check.' }, { type: 'text', text: 'All done.' }]));
    expect(parts.parts).toHaveLength(CHAT_PARTS_MAX - 99);
    expect(parts.parts.at(-1)).toEqual({ type: 'text', text: 'All done.' });
  });
});

describe('a post the agent starts by itself', () => {
  const hooks = { placed: () => undefined, result: () => null, held: () => false };
  const DONE = { state: 'done', error: null } as const;

  test('a post with only notes never shows: nothing is sent', () => {
    const lines: unknown[] = [];
    const post = new Reply('p1', 'post', (line) => lines.push(line), hooks);
    post.parts.take(assistant('m1', [{ type: 'thinking', thinking: 'The worker is done, nothing to add.' }]));
    post.finish(DONE);
    expect(lines).toEqual([]);
  });

  test('a post sends its held notes first, in order, once it shows something else', () => {
    const lines: Record<string, unknown>[] = [];
    const post = new Reply('p1', 'post', (line) => lines.push(line), hooks);
    post.parts.take(assistant('m1', [{ type: 'thinking', thinking: 'Checking the report.' }, { type: 'text', text: 'The report is ready.' }]));
    post.finish(DONE);
    expect(lines.map((line) => line.t)).toEqual(['post', 'part', 'delta', 'part', 'delta', 'done']);
    expect(lines[1]).toMatchObject({ n: 0, part: { type: 'text', note: true }, r: 'p1' });
    expect(lines[3]).toMatchObject({ n: 1, part: { type: 'text' }, r: 'p1' });
  });

  test('a turn is not held: its notes are sent at once', () => {
    const lines: Record<string, unknown>[] = [];
    const turn = new Reply('t1', 'turn', (line) => lines.push(line), hooks);
    turn.parts.take(assistant('m1', [{ type: 'thinking', thinking: 'Looking.' }]));
    expect(lines.map((line) => line.t)).toEqual(['part', 'delta']);
  });
});
