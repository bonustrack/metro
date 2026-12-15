import { describe, expect, test } from 'bun:test';
import { CHAT_PARTS_MAX, chatPartOf, TOOL_TEXT_MAX } from '../src/chat.js';
import { workerParts } from '../src/chat-worker.js';

const assistant = (...content: unknown[]): Record<string, unknown> => ({ type: 'assistant', message: { role: 'assistant', content } });
const user = (...content: unknown[]): Record<string, unknown> => ({ type: 'user', message: { role: 'user', content } });

describe("a worker's own conversation as chat parts", () => {
  test('text and tool calls in order, each tool paired with its result, the task itself left out', () => {
    const parts = workerParts([
      user({ type: 'text', text: 'List the files in your home folder.' }),
      assistant({ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls ~' } }),
      user({ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'a.txt\nb.txt' }, { type: 'image' }] }),
      assistant({ type: 'tool_use', id: 'toolu_2', name: 'Read', input: {} }),
      user({ type: 'tool_result', tool_use_id: 'toolu_2', content: 'no such file', is_error: true }),
      assistant({ type: 'text', text: '   ' }, { type: 'text', text: 'Two files.' }),
    ]);
    expect(parts).toEqual([
      { type: 'text', text: 'Looking.' },
      { type: 'tool', id: 'toolu_1', name: 'Bash', input: '{"command":"ls ~"}', result: 'a.txt\nb.txt\n[image]', ok: true },
      { type: 'tool', id: 'toolu_2', name: 'Read', input: '', result: 'no such file', ok: false },
      { type: 'text', text: 'Two files.' },
    ]);
  });

  test('the report a worker hands back is its own text, and the handback call itself is not a step', () => {
    const parts = workerParts([
      assistant({ type: 'tool_use', id: 'toolu_h', name: 'SubagentHandback', input: { message: 'Soft rain,\nthirsty leaves.' } }),
      user({ type: 'tool_result', tool_use_id: 'toolu_h', content: '{"success":true}' }),
      assistant({ type: 'tool_use', id: 'toolu_e', name: 'SubagentHandback', input: { message: '  ' } }),
      assistant({ type: 'tool_use', id: 'toolu_x', name: 'SubagentHandback', input: 'odd' }),
    ]);
    expect(parts).toEqual([{ type: 'text', text: 'Soft rain,\nthirsty leaves.' }]);
  });

  test('a worker that starts its own worker names it on the step, so that worker can be read too', () => {
    const parts = workerParts([
      assistant({ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'Check the logs' } }),
      { ...user({ type: 'tool_result', tool_use_id: 'toolu_a', content: 'Async agent launched successfully.' }), toolUseResult: { agentId: 'a6838a97b2e28dc45', isAsync: true } },
      assistant({ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: {} }),
      { ...user({ type: 'tool_result', tool_use_id: 'toolu_b', content: 'ok' }), toolUseResult: { agentId: '../../etc' } },
    ]);
    expect(parts.map((part) => (part.type === 'tool' ? [part.id, part.worker] : null))).toEqual([['toolu_a', 'a6838a97b2e28dc45'], ['toolu_b', undefined]]);
  });

  test('a worker started by a worker carries when it started, from the line of the session, and no other step does', () => {
    const at = '2026-12-16T01:02:03.000Z';
    const parts = workerParts([
      { ...assistant({ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: {} }, { type: 'tool_use', id: 'toolu_b', name: 'Bash', input: {} }), timestamp: at },
      { ...assistant({ type: 'tool_use', id: 'toolu_c', name: 'Task', input: {} }), timestamp: 'soon' },
      assistant({ type: 'tool_use', id: 'toolu_d', name: 'Agent', input: {} }),
    ]);
    expect(parts.map((part) => (part.type === 'tool' ? part.since : null))).toEqual([Date.parse(at), undefined, undefined, undefined]);
    expect(parts.map(chatPartOf)).toEqual(parts);
  });

  test('a running tool has no result yet, a stray result is ignored, odd lines are skipped', () => {
    const parts = workerParts([
      { type: 'summary', summary: 'x' },
      user({ type: 'tool_result', tool_use_id: 'nobody', content: 'ignored' }),
      assistant({ type: 'tool_use', id: 'toolu_3', name: 'mcp__metro__send', input: { line: 'x' } }),
      assistant('not a block', { type: 'tool_use', name: 'NoId' }),
      { type: 'assistant', message: 'not an object' },
    ]);
    expect(parts).toEqual([{ type: 'tool', id: 'toolu_3', name: 'mcp__metro__send', input: '{"line":"x"}', result: null, ok: null }]);
  });

  test('sizes are capped, names are made safe, and only the last parts are kept', () => {
    const long = 'x'.repeat(TOOL_TEXT_MAX * 2);
    const [tool] = workerParts([assistant({ type: 'tool_use', id: 'a b<c>', name: 'Odd Name!', input: { long } }), user({ type: 'tool_result', tool_use_id: 'a b<c>', content: long })]);
    expect(tool).toMatchObject({ id: 'a_b_c_', name: 'Odd_Name_' });
    expect(tool?.type === 'tool' ? [tool.input.length, tool.result?.length] : []).toEqual([TOOL_TEXT_MAX, TOOL_TEXT_MAX]);
    const many = workerParts(Array.from({ length: CHAT_PARTS_MAX + 20 }, (_, n) => assistant({ type: 'text', text: `step ${String(n)}` })));
    expect(many.length).toBe(CHAT_PARTS_MAX);
    expect(many[0]).toEqual({ type: 'text', text: 'step 20' });
    for (const part of [...workerParts([assistant({ type: 'text', text: 'ok' })]), tool]) expect(chatPartOf(part)).toEqual(part ?? null);
  });

  test('a tool part keeps a worker id only when it is a plain id', () => {
    const base = { type: 'tool', id: 'toolu_9', name: 'Agent', input: '', result: null, ok: null };
    expect(chatPartOf({ ...base, worker: 'a765887d700d56a5e' })).toEqual({ ...base, worker: 'a765887d700d56a5e' });
    for (const worker of ['../x', 'a/b', '', 'x'.repeat(65), 7, 'a b']) expect(chatPartOf({ ...base, worker })).toEqual(base);
  });
});
