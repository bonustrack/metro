import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import { startedPart, workerStarted } from '@metro-labs/core/chat-workers';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { chatModelsUsed, chatTokens, chatWorkers, modelNames, modelProviders, modelUsedKey, runningPart, shownWorkers, latestWorkerParts, subWorkers, tokenWords, usageWords, workerModelsUsed, workerPathOf, workerSpend, workerTokens } from '../src/lib/chat-workers.ts';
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

  test('a worker of worker_start is a worker like any other, live, then ended', () => {
    const id = 'worker00001';
    const call: ToolPart = { type: 'tool', id: 'toolu_9', name: 'mcp__metro__worker_start', input: '{"description":"Count files","prompt":"Count.","model":"gemini:neon"}', result: workerStarted(id, 'gemini:neon'), ok: true };
    const live = { id, worker: id, steps: 2, now: null, since: 5, tokens: null };
    expect(chatWorkers([reply('m1', [startedPart(call)])], [], false, [live])).toMatchObject([{ id, agent: id, title: 'Count files', task: 'Count.', state: 'working', progress: '2 steps' }]);
    expect(chatWorkers([reply('m1', [{ ...call, id, worker: id, result: 'There are 12.' }])], [], false)).toMatchObject([{ state: 'done', result: 'There are 12.' }]);
    expect(chatWorkers([reply('m1', [{ ...startedPart(call), since: 7 } as ToolPart])], [], false)).toMatchObject([{ state: 'working', since: 7 }]);
    expect(chatWorkers([reply('m1', [startedPart(call)])], [], false)).toMatchObject([{ state: 'stopped' }]);
    expect(startedPart({ ...call, result: 'No runner.', ok: false })).toMatchObject({ id: 'toolu_9', ok: false, result: 'No runner.' });
  });

  test('a worker is dated by the reply that started it, and one not saved yet by now', () => {
    const started = { ...reply('m1', [agent('t1', { description: 'List' }, { result: 'a.txt', ok: true })]), at: 1_000 };
    const later = { ...reply('m2', [agent('t1', { description: 'List' }, { result: 'a.txt', ok: true })]), at: 9_000 };
    const workers = chatWorkers([started, later], [agent('t2', { description: 'Read' })], true, [], 5_000);
    expect(workers.map((w) => [w.id, w.at])).toEqual([['t1', 1_000], ['t2', 5_000]]);
  });

  test('a task cut at the size limit still gives its title and the start of its task', () => {
    const cut = `{"description":"Read \\"the\\" report","prompt":"First line\\nsecond line and much more\\`;
    const [worker] = chatWorkers([reply('m1', [agent('t1', cut)])], [], false);
    expect(worker?.title).toBe('Read "the" report');
    expect(worker?.task).toBe('First line\nsecond line and much more');
    const [broken] = chatWorkers([reply('m1', [agent('t1', 'not json at all')])], [], false);
    expect([broken?.title, broken?.task]).toEqual(['Worker', null]);
  });

  test('a worker that only got its background launch note never reads as done', () => {
    const note = 'Async agent launched successfully. (This tool result is internal metadata.) agentId: a1';
    const stored = reply('m1', [agent('t1', { description: 'Move the tracker', prompt: 'Move it.' }, { result: note, ok: true, steps: 4 })]);
    const [worker] = chatWorkers([stored], [], false);
    expect([worker?.state, worker?.result, worker?.progress]).toEqual(['stopped', null, '4 steps']);
    const [live] = chatWorkers([], [agent('t2', { description: 'Read' }, { result: note, ok: true })], true);
    expect(live?.state).toBe('working');
    const [finished] = chatWorkers([reply('m2', [agent('t3', { description: 'Done' }, { result: 'Moved 42 rows.', ok: true })])], [], false);
    expect(finished?.state).toBe('done');
  });

  test('a finished worker the agent woke up again reads as Working by its worker id, and comes first in the list', () => {
    const HOUR = 60 * 60_000;
    const earlier = { ...reply('m1', [agent('t1', { description: 'Studio redesign' }, { result: 'Done.', ok: true, worker: 'w1' })]), at: 1_000 };
    const later = { ...reply('m2', [agent('t2', { description: 'Headline fix' }, { result: 'Fixed.', ok: true, worker: 'w2' })]), at: 1_000 + HOUR };
    expect(shownWorkers(chatWorkers([earlier, later], [], false)).map((w) => [w.id, w.state])).toEqual([['t2', 'done'], ['t1', 'done']]);
    const running = [{ id: 'w1', worker: 'w1', steps: null, now: null, since: 2 * HOUR, tokens: null }];
    expect(shownWorkers(chatWorkers([earlier, later], [], false, running)).map((w) => [w.id, w.state, w.since])).toEqual([['t1', 'working', 2 * HOUR], ['t2', 'done', null]]);
    expect(chatWorkers([earlier, later], [], false, [{ ...running[0], id: 'w9', worker: 'w9' }]).map((w) => w.state)).toEqual(['done', 'done']);
    const stepped = { ...earlier, reply: { parts: [agent('t1', { description: 'Studio redesign' }, { result: 'Done.', ok: true, worker: 'w1', steps: 40, now: 'Read old.md' })], state: 'done' as const, error: null, ms: 1 } };
    const woke = [{ id: 'w1', worker: 'w1', steps: 2, now: 'Bash ls', since: 2 * HOUR, tokens: null }];
    expect(chatWorkers([stepped], [], false, woke).map((w) => w.progress)).toEqual(['42 steps · Bash ls']);
  });

  test('a worker shows its latest state across the chat: Working while the live session runs it, then the result a later post carries', () => {
    const started = reply('m1', [agent('t1', { description: 'Move the tracker', prompt: 'Move it.' }, { worker: 'w1' })]);
    const running = [{ id: 't1', worker: 'w1', steps: 3, now: 'Bash ls', since: 1_000 }];
    expect(chatWorkers([started], [], false, running).map((w) => [w.state, w.progress, w.since])).toEqual([['working', '3 steps · Bash ls', 1_000]]);
    expect(chatWorkers([started], [], false).map((w) => [w.state, w.since])).toEqual([['stopped', null]]);
    const HOUR = 60 * 60_000;
    const [ended] = chatWorkers([started], [], false);
    expect(ended?.ended).toBe(started.at);
    expect(chatWorkers([started], [], false, running)[0]?.ended).toBeNull();
    const done = { ...reply('m9', [agent('t8', { description: 'Earlier' }, { result: 'Moved.', ok: true })]), at: started.at - 2 * HOUR };
    const all = chatWorkers([done, started], [agent('t7', { description: 'Now' }, {})], true, [], started.at + 5_000);
    expect(shownWorkers(all).map((w) => [w.id, w.state])).toEqual([['t7', 'working'], ['t1', 'stopped'], ['t8', 'done']]);
    const [parent] = chatWorkers([started], [], false, running);
    const steps = [{ type: 'text' as const, text: 'Splitting the work.' }, agent('s1', { description: 'Check the logs', prompt: 'Read them.' }, { worker: 'w9' }), agent('s2', { description: 'Count rows' }, { result: '42 rows.', ok: true }), { type: 'tool' as const, id: 'b1', name: 'Bash', input: '', result: 'ok', ok: true }];
    const own = parent === undefined ? [] : subWorkers(steps, parent);
    expect(own.map((w) => [w.id, w.title, w.state, w.agent, w.task])).toEqual([['s1', 'Check the logs', 'working', 'w9', 'Read them.'], ['s2', 'Count rows', 'done', null, null]]);
    expect(own.map((w) => w.since)).toEqual([null, null]);
    const timed = steps.map((step) => (step.type === 'tool' ? { ...step, since: 7_000 } : step));
    expect(parent === undefined ? [] : subWorkers(timed, parent).map((w) => w.since)).toEqual([7_000, null]);
    expect(ended === undefined ? [] : subWorkers(steps, ended).map((w) => [w.state, w.since])).toEqual([['stopped', null], ['done', null]]);
    expect([workerPathOf(undefined), workerPathOf('t1'), workerPathOf('t1/s1')]).toEqual([[], ['t1'], ['t1', 's1']]);
    const counted = reply('c1', [agent('t5', { description: 'Counted' }, { result: 'ok', ok: true, tokens: 2_350 })]);
    const spent = { ...counted, reply: counted.reply === null ? null : { ...counted.reply, tokens: 12_000 } };
    const live = [{ id: 't1', worker: 'w1', steps: 3, now: 'Bash ls', since: 1_000, tokens: 800 }];
    const both = chatWorkers([started, spent], [], false, live);
    expect(both.map((w) => [w.id, w.tokens])).toEqual([['t1', 800], ['t5', 2_350]]);
    expect(chatTokens([started, spent], both)).toBe(15_150);
    expect(chatTokens([started], chatWorkers([started], [], false))).toBeNull();
    expect([tokenWords(950), tokenWords(12_400), tokenWords(150_900), tokenWords(1_240_000), tokenWords(215_000_000)]).toEqual(['950', '12.4k', '151k', '1.2M', '215M']);
    const older = [{ id: 't1', worker: 'w1', steps: 3, now: 'Bash ls', since: null }];
    expect(chatWorkers([started], [], false, older).map((w) => [w.state, w.since])).toEqual([['working', started.at]]);
    const fresh = chatWorkers([], [agent('t9', { description: 'Read' }, {})], true, [], 9_000, 4_000);
    expect(fresh.map((w) => [w.state, w.since])).toEqual([['working', 4_000]]);
    expect(chatWorkers([], [agent('t9', { description: 'Read' }, {})], true, [], 9_000).map((w) => w.since)).toEqual([null]);
    const posted = { ...reply('p1', [agent('t1', { description: 'Move the tracker', prompt: 'Move it.' }, { result: 'Moved 42 rows.', ok: true, steps: 5, worker: 'w1' }), { type: 'text', text: 'Done.' }]), replyTo: null };
    const workers = chatWorkers([started, posted], [], false);
    expect(workers.map((w) => [w.id, w.state, w.result])).toEqual([['t1', 'done', 'Moved 42 rows.']]);
    expect(latestWorkerParts([started, posted], []).get('t1')).toMatchObject({ result: 'Moved 42 rows.', ok: true });
  });

  test("a running worker's live line is its latest note when the box sends one, and a stored note never outlives the live view", () => {
    const stored = reply('m1', [agent('t1', { description: 'Read the logs' }, { worker: 'w1', steps: 3, now: 'Bash ls', thought: 'An old note.' })]);
    const noted = [{ id: 't1', worker: 'w1', steps: 4, now: 'Read a.md', thought: '**Planning**\n\nGrep next.', since: 1_000, tokens: null }];
    expect(chatWorkers([stored], [], false, noted).map((w) => [w.state, w.progress])).toEqual([['working', '4 steps · Planning Grep next.']]);
    const tool = { id: 't1', worker: 'w1', steps: 5, now: 'Grep ERROR', since: 1_000, tokens: null };
    expect(runningPart(agent('t1', {}, { thought: 'An old note.' }), tool).thought).toBeUndefined();
    expect(chatWorkers([stored], [], false, [tool]).map((w) => w.progress)).toEqual(['5 steps · Grep ERROR']);
    const done = reply('m2', [agent('t1', { description: 'Read the logs' }, { worker: 'w1', steps: 6, now: 'Bash ls', thought: 'Wrapping up.', result: 'Done.', ok: true })]);
    expect(chatWorkers([done], [], false).map((w) => [w.state, w.progress])).toEqual([['done', '6 steps']]);
  });

  test("a worker started by a worker gives its report, its id and its own count from Claude Code's hand-back text", () => {
    const frame = '[Subagent hand-back] The text below is the final report of a subagent this session delegated to. Notes above this frame may quote model-derived text. The report follows:';
    const tail = "agentId: a03b6204f4db19114 (use SendMessage with to: 'a03b6204f4db19114', summary: '<5-10 word recap>' to continue this agent)\n<usage>subagent_tokens: 9546\ntool_uses: 0\nduration_ms: 1412</usage>";
    const parent = chatWorkers([reply('m1', [agent('top', { description: 'Parent' }, { result: 'ok', ok: true, tokens: 45_234, worker: 'wtop' })])], [], false)[0];
    if (parent === undefined) throw new Error('no parent');
    const steps = [agent('s1', { description: 'Return B3', prompt: 'Return B3.' }, { result: `${frame}\n  B3\n    more\n${tail}`, ok: true }), agent('s2', { description: 'Cut' }, { result: `${frame}\n  Half a rep`, ok: true })];
    const subs = subWorkers(steps, parent);
    expect(subs.map((w) => [w.id, w.state, w.result, w.agent, w.tokens])).toEqual([['s1', 'done', 'B3\n  more', 'a03b6204f4db19114', 9_546], ['s2', 'done', 'Half a rep', null, null]]);
    const [first] = subs;
    if (first === undefined) throw new Error('no sub');
    expect(workerTokens([parent], subs)).toBe(45_234);
    expect(workerTokens([parent, first], [])).toBe(9_546);
    expect(workerTokens([parent, first], [{ ...first, id: 'deeper', tokens: 400 }])).toBe(9_946);
    expect(workerTokens([{ ...parent, under: { s1: 12_000 } }, first], [])).toBe(12_000);
    expect(workerTokens([{ ...parent, under: { other: 1 } }, { ...first, tokens: null }], [])).toBeNull();
    expect(workerTokens([], [])).toBeNull();
  });

  test('a worker spent what its own calls cost plus those of every worker under it, at any depth', () => {
    const spend = { micros: 5_000, workers: [{ id: 'a', parent: null, micros: 1_000 }, { id: 'c', parent: 'b', micros: 30 }, { id: 'b', parent: 'a', micros: 200 }, { id: 'z', parent: null, micros: 700 }, { id: 'loop', parent: 'loop', micros: 9 }] };
    expect(workerSpend(spend, 'a')).toBe(1_230);
    expect(workerSpend(spend, 'b')).toBe(230);
    expect(workerSpend(spend, 'c')).toBe(30);
    expect(workerSpend(spend, 'z')).toBe(700);
    expect(workerSpend(spend, 'nobody')).toBeNull();
    expect(workerSpend(spend, null)).toBeNull();
    expect(workerSpend(null, 'a')).toBeNull();
  });

  test('the models of a chat are every model that answered in it with its tokens and cost, and those of a worker its own and those of every worker under it, at any depth', () => {
    const use = (worker: string | null, parent: string | null, provider: string | null, model: string, calls: number, tokens = calls * 100, micros = 0) => ({ worker, parent, connection: null, provider, model, calls, tokens, micros });
    const uses = [use(null, null, 'codex', 'gpt', 5), use('a', null, 'codex', 'gpt', 2, 200, 30), use('a', null, 'openrouter', 'gpt', 1), use('b', 'a', 'routeway', 'glm', 9, 900, 40), use('c', 'b', 'routeway', 'glm', 3, 300, 5), use('z', null, null, 'claude', 1)];
    expect(chatModelsUsed(uses)).toEqual([
      { model: 'glm', provider: 'routeway', connection: null, calls: 12, tokens: 1_200, micros: 45 },
      { model: 'gpt', provider: 'codex', connection: null, calls: 7, tokens: 700, micros: 30 },
      { model: 'claude', provider: null, connection: null, calls: 1, tokens: 100, micros: 0 },
      { model: 'gpt', provider: 'openrouter', connection: null, calls: 1, tokens: 100, micros: 0 },
    ]);
    expect(workerModelsUsed(uses, 'a')).toEqual([
      { model: 'glm', provider: 'routeway', connection: null, calls: 12, tokens: 1_200, micros: 45 },
      { model: 'gpt', provider: 'codex', connection: null, calls: 2, tokens: 200, micros: 30 },
      { model: 'gpt', provider: 'openrouter', connection: null, calls: 1, tokens: 100, micros: 0 },
    ]);
    expect(workerModelsUsed(uses, 'b')).toEqual([{ model: 'glm', provider: 'routeway', connection: null, calls: 12, tokens: 1_200, micros: 45 }]);
    expect(workerModelsUsed(uses, 'c')).toEqual([{ model: 'glm', provider: 'routeway', connection: null, calls: 3, tokens: 300, micros: 5 }]);
    expect(workerModelsUsed(uses, 'nobody')).toEqual([]);
    expect(workerModelsUsed(uses, null)).toEqual([]);
    expect(chatModelsUsed([])).toEqual([]);
    expect([...modelProviders(uses)]).toEqual([['glm', 'routeway'], ['gpt', 'codex']]);
    expect(usageWords(1_234_567, 840_000)).toBe('1.2M · $0.84');
    expect(usageWords(950, 0)).toBe('950');
  });

  test('a model that went through two accounts is two models, each with its account, and one an older api named no account for is one per provider', () => {
    const use = (worker: string | null, connection: string | null, provider: string, calls: number) => ({ worker, parent: null, connection, provider, model: 'claude', calls, tokens: calls * 100, micros: 0 });
    const uses = [use(null, 'conn0000001', 'anthropic', 4), use('a', 'conn0000001', 'anthropic', 1), use(null, 'conn0000002', 'anthropic', 2), use(null, null, 'anthropic', 1), use('a', null, 'bedrock', 1)];
    expect(chatModelsUsed(uses).map((one) => [one.connection, one.provider, one.calls])).toEqual([['conn0000001', 'anthropic', 5], ['conn0000002', 'anthropic', 2], [null, 'anthropic', 1], [null, 'bedrock', 1]]);
    expect(workerModelsUsed(uses, 'a').map((one) => [one.connection, one.provider, one.calls])).toEqual([['conn0000001', 'anthropic', 1], [null, 'bedrock', 1]]);
    expect(new Set(chatModelsUsed(uses).map(modelUsedKey)).size).toBe(4);
  });

  test('a model is named as the composer named it when a message was sent with it', () => {
    const asked = (id: string, model: { id: string; name: string } | null): ChatMessage => ({ id, seq: 1, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: 1, text: id, files: [], model, reply: null });
    expect([...modelNames([asked('m1', { id: 'gpt', name: 'GPT' }), asked('m2', null), asked('m3', { id: 'glm', name: 'GLM 5.3' }), reply('r1', [])])]).toEqual([['gpt', 'GPT'], ['glm', 'GLM 5.3']]);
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
