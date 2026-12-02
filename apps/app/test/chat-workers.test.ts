import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { chatWorkers, stepsAllowed } from '../src/lib/chat-workers.ts';
import { chatSidebarWidth, createPaneWidth, listPaneWidth } from '../src/lib/pane-width.ts';

const agent = (id: string, input: Record<string, unknown> | string, extra: Partial<ToolPart> = {}): ToolPart => ({
  type: 'tool',
  id,
  name: 'Agent',
  input: typeof input === 'string' ? input : JSON.stringify(input),
  result: null,
  ok: null,
  ...extra,
});

const reply = (id: string, parts: ChatPart[]): ChatMessage => ({ id, seq: 1, role: 'assistant', author: null, replyTo: null, answeredBy: null, at: 1, text: null, files: [], reply: { parts, state: 'done', error: null, ms: 1 } });

describe('the workers of a chat', () => {
  test('each Agent call is a worker, in order, with its state, its steps and its worker id', () => {
    const stored = reply('m1', [
      { type: 'text', text: 'Starting two workers.' },
      agent('t1', { description: 'List  files', prompt: 'List the files.' }, { result: 'a.txt', ok: true, steps: 3, worker: 'w1' }),
      agent('t2', { description: 'Write a haiku', prompt: 'Write one.' }, { result: 'Rate limited', ok: false, steps: 1 }),
      agent('t3', { prompt: 'No title.' }),
      { type: 'tool', id: 't4', name: 'Bash', input: '{}', result: '', ok: true },
    ]);
    const live = [agent('t5', { description: 'Check the logs', prompt: 'Read them.' }, { steps: 2, now: 'Read app.log' }), agent('t1', { description: 'duplicate' })];
    const workers = chatWorkers([stored], live, true);
    expect(workers.map((w) => [w.id, w.title, w.state, w.progress, w.agent])).toEqual([
      ['t1', 'List files', 'done', '3 steps', 'w1'],
      ['t2', 'Write a haiku', 'failed', '1 step', null],
      ['t3', 'Worker', 'stopped', '', null],
      ['t5', 'Check the logs', 'working', '2 steps · Read app.log', null],
    ]);
    expect(workers[0]?.task).toBe('List the files.');
    expect(chatWorkers([stored], live, false).at(-1)?.state).toBe('stopped');
  });

  test('a task cut at the size limit still gives its title and the start of its task', () => {
    const cut = `{"description":"Read \\"the\\" report","prompt":"First line\\nsecond line and much more\\`;
    const [worker] = chatWorkers([reply('m1', [agent('t1', cut)])], [], false);
    expect(worker?.title).toBe('Read "the" report');
    expect(worker?.task).toBe('First line\nsecond line and much more');
    const [broken] = chatWorkers([reply('m1', [agent('t1', 'not json at all')])], [], false);
    expect([broken?.title, broken?.task]).toEqual(['Worker', null]);
  });

  test('worker steps are asked only of a live box on beta.345 or later', () => {
    const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.345', owner: null, ...extra });
    expect(stepsAllowed(status({}))).toBe(true);
    expect(stepsAllowed(status({ version: '0.1.0-beta.344' }))).toBe(false);
    expect(stepsAllowed(status({ state: 'offline' }))).toBe(false);
    expect(stepsAllowed(undefined)).toBe(false);
  });
});

describe('pane widths', () => {
  beforeEach(() => {
    configurePlatform({ kv: memoryKeyValue() });
  });

  test('a width starts at its default, stays in its range, is kept, and a reset brings the default back', () => {
    const pane = createPaneWidth({ key: 'test.pane', initial: 300, min: 200, max: 400 });
    expect(pane.get()).toBe(300);
    pane.set(1_000);
    expect(pane.get()).toBe(400);
    pane.set(123.6);
    expect(pane.get()).toBe(200);
    pane.set(250.4);
    expect(createPaneWidth({ key: 'test.pane', initial: 300, min: 200, max: 400 }).get()).toBe(250);
    pane.reset();
    expect(createPaneWidth({ key: 'test.pane', initial: 300, min: 200, max: 400 }).get()).toBe(300);
  });

  test('a kept value out of range or unreadable falls back safely, and the two panes keep Stage’s ranges', () => {
    configurePlatform({ kv: memoryKeyValue({ 'metro.pane.list': '99999', 'metro.pane.chat-side': 'wide' }) });
    expect(createPaneWidth({ key: 'metro.pane.list', initial: 320, min: 280, max: 600 }).get()).toBe(600);
    expect(createPaneWidth({ key: 'metro.pane.chat-side', initial: 260, min: 200, max: 400 }).get()).toBe(260);
    expect([listPaneWidth.get() >= 280, chatSidebarWidth.get() >= 200]).toEqual([true, true]);
  });
});
