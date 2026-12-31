import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { answerPrompt, forgetAllPrompts, pendingPrompts } from '../src/approvals/pending.ts';
import { LIVE_MAX, RUNNING_MAX } from '../src/chat/turns.ts';
import { WorkersReport } from '../src/chat/workers-report.ts';
import { ALICE, ALICE_ID, only, rig as makeRig, startTurn, tick, until, type FakeChild, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const SESSION = 'a7fb5be2-f586-40cd-a384-7121b757f759';
const POST = 'post0000001';

const rigs: Rig[] = [];
const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
  forgetAllPrompts();
});

const send = (made: Rig, id: string, prompt: string, chat = CHAT): { queued: boolean } => made.turns.start({ id, chat, author: ALICE_ID, prompt, from: ALICE });

function answer(child: FakeChild, r: string, text: string): void {
  child.say({ t: 'part', r, n: 0, part: { type: 'text', text } });
  child.say({ t: 'done', r, state: 'done', error: null });
}

const worker = { id: 'toolu_w1', worker: 'a1eb51501f16ba370', steps: 2, now: 'Bash ls' };

describe('a chat answers at once, keeps its workers running and posts their result later', () => {
  test('a message sent while the agent answers goes straight into the same session and gets its own reply', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'session', id: SESSION });
    expect(send(made, 'msg00000002', 'and this?')).toEqual({ queued: true });
    expect(made.children).toHaveLength(1);
    await tick();
    expect(child.sent[0]).toMatchObject({ t: 'turn', id: 'msg00000001', resume: null });
    expect(child.sent[1]).toEqual({ t: 'turn', id: 'msg00000002', prompt: 'and this?', from: ALICE });
    answer(child, 'msg00000001', 'First');
    answer(child, 'msg00000002', 'Second');
    await tick(30);
    expect(made.posted.map((saved) => [saved.message, saved.answers, saved.reply.parts])).toEqual([
      ['msg00000001', ['msg00000001'], [{ type: 'text', text: 'First' }]],
      ['msg00000002', ['msg00000002'], [{ type: 'text', text: 'Second' }]],
    ]);
  });

  test('a reply is saved as soon as it is done, and the session keeps running for its workers without a signal', async () => {
    const made = fresh();
    const turn = startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    answer(child, 'msg00000001', 'I started a worker.');
    await tick(80);
    expect(turn.view(0)).toMatchObject({ done: true, delivery: 'saved' });
    expect(made.signals).toEqual([]);
    expect(child.sent.some((line) => line.t === 'end')).toBe(false);
    expect(await made.turns.watchLive(CHAT, -1, 10)).toMatchObject({ alive: true, workers: [worker], post: null });
  });

  test('a chat whose session only waits on workers takes no place, and live sessions are capped with an honest refusal', async () => {
    const made = fresh();
    for (let i = 1; i <= LIVE_MAX; i += 1) {
      startTurn(made, i, `chat000000${String(i)}`);
      only(made.children, i - 1).say({ t: 'workers', workers: [worker] });
      answer(only(made.children, i - 1), `msg0000000${String(i)}`, 'Started.');
      await until(() => made.turns.runningCount() === 0);
    }
    expect(made.turns.runningCount()).toBe(0);
    expect(made.turns.liveCount()).toBe(LIVE_MAX);
    expect(() => startTurn(made, LIVE_MAX + 1, 'chat0000027')).toThrow(`keeps ${String(LIVE_MAX)} chats open while their workers run`);
  });

  test('a post from the agent is saved as a follow-up after the last message its session answered, and the live view shows it while it is written', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    answer(child, 'msg00000001', 'Started.');
    child.say({ t: 'post', r: POST });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'text', text: 'The worker moved 42 rows.' } });
    await until(() => made.turns.find(POST) !== undefined);
    await tick(10);
    const shown = (await made.turns.watchLive(CHAT, -1, 10)).post;
    expect(shown).toMatchObject({ id: POST, parts: [{ type: 'text', text: 'The worker moved 42 rows.' }], done: false });
    expect(shown?.since).toBeGreaterThan(0);
    child.say({ t: 'done', r: POST, state: 'done', error: null });
    await tick(30);
    expect(made.followed).toEqual([{ chat: CHAT, id: POST, after: 'msg00000001', reply: expect.objectContaining({ parts: [{ type: 'text', text: 'The worker moved 42 rows.' }], state: 'done' }) }]);
    expect((await made.turns.watchLive(CHAT, -1, 10)).post).toBeNull();
  });

  test('idle ends the session, and the next message starts a new one that resumes the conversation', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'session', id: SESSION });
    answer(child, 'msg00000001', 'Done.');
    child.say({ t: 'idle' });
    await tick(20);
    expect(child.sent.at(-1)).toEqual({ t: 'end' });
    child.exit(0);
    await tick(20);
    expect((await made.turns.watchLive(CHAT, -1, 10)).alive).toBe(false);
    send(made, 'msg00000002', 'again');
    await tick();
    expect(only(made.children, 1).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002', resume: SESSION });
  });

  test('metro.box hears when a chat starts and stops having workers, and when its session ends with workers running', async () => {
    const heard: [string, boolean][] = [];
    const report = new WorkersReport((chat, running) => {
      heard.push([chat, running]);
      return Promise.resolve();
    });
    const made = fresh({ workers: report.note });
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    child.say({ t: 'workers', workers: [{ ...worker, steps: 3 }] });
    answer(child, 'msg00000001', 'I started a worker.');
    await tick();
    expect(heard).toEqual([[CHAT, true]]);
    child.say({ t: 'workers', workers: [] });
    child.say({ t: 'workers', workers: [worker] });
    await tick();
    child.exit(0);
    await tick();
    expect(heard).toEqual([[CHAT, true], [CHAT, false], [CHAT, true], [CHAT, false]]);
  });

  test('metro.box hears that a chat works while the agent goes on by itself, until its last post is saved', async () => {
    const heard: [string, boolean][] = [];
    const report = new WorkersReport((chat, running) => {
      heard.push([chat, running]);
      return Promise.resolve();
    });
    const made = fresh({ workers: report.note });
    startTurn(made, 1);
    const child = only(made.children);
    answer(child, 'msg00000001', 'First part done.');
    await tick(30);
    expect(heard).toEqual([]);
    child.say({ t: 'post', r: POST });
    await tick();
    expect(heard).toEqual([[CHAT, true]]);
    answer(child, POST, 'Second part done.');
    child.say({ t: 'post', r: 'post0000002' });
    await tick(30);
    expect(heard).toEqual([[CHAT, true]]);
    answer(child, 'post0000002', 'All done.');
    await tick(30);
    expect(made.followed).toHaveLength(2);
    expect(heard).toEqual([[CHAT, true], [CHAT, false]]);
    child.say({ t: 'post', r: 'post0000003' });
    await tick();
    child.exit(0);
    await tick(30);
    expect(heard.slice(2)).toEqual([[CHAT, true], [CHAT, false]]);
  });

  test('a message sent while the session is ending waits for it to exit, then starts a new one', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    answer(child, 'msg00000001', 'Done.');
    child.say({ t: 'idle' });
    await tick(20);
    expect(send(made, 'msg00000002', 'one more')).toEqual({ queued: true });
    expect(made.children).toHaveLength(1);
    child.exit(0);
    await until(() => made.children.length === 2);
    expect(only(made.children, 1).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002' });
  });

  test('stop ends the answer in progress and answers the messages the session had not started as stopped, one reply each', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    send(made, 'msg00000002', 'second');
    send(made, 'msg00000003', 'third');
    expect(made.turns.stop('msg00000003')).toBe(true);
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'stop' });
    for (const r of ['msg00000002', 'msg00000003', 'msg00000001']) child.say({ t: 'done', r, state: 'stopped', error: null });
    await tick(30);
    expect(made.posted.map((saved) => [saved.message, saved.answers, saved.reply.state])).toEqual([
      ['msg00000002', ['msg00000002'], 'stopped'],
      ['msg00000003', ['msg00000003'], 'stopped'],
      ['msg00000001', ['msg00000001'], 'stopped'],
    ]);
    expect(made.signals).toEqual([]);
    expect(made.turns.stop('msg00000001')).toBe(false);
  });

  test("stop on a message waiting behind a worker's post ends that message only: no signal, and the post is still saved", async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    answer(child, 'msg00000001', 'Started.');
    child.say({ t: 'post', r: POST });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'text', text: 'Half done' } });
    await tick(20);
    send(made, 'msg00000002', 'and now?');
    expect(made.turns.stop('msg00000002')).toBe(true);
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'stop' });
    child.say({ t: 'done', r: 'msg00000002', state: 'stopped', error: null });
    await tick(80);
    expect(made.signals).toEqual([]);
    expect(made.posted.at(-1)).toMatchObject({ message: 'msg00000002', reply: { state: 'stopped' } });
    child.say({ t: 'done', r: POST, state: 'done', error: null });
    await tick(30);
    expect(made.followed).toEqual([expect.objectContaining({ id: POST, reply: expect.objectContaining({ parts: [{ type: 'text', text: 'Half done' }] }) })]);
  });

  test('stop workers reaches the session only while workers run, and an approval in a post is answered through the live session', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    expect(made.turns.stopWorkers(CHAT)).toBe(false);
    child.say({ t: 'workers', workers: [worker] });
    child.say({ t: 'ask', id: 'abcde', of: ['msg00000001'] });
    await tick();
    expect(made.turns.stopWorkers(CHAT)).toBe(true);
    expect(made.turns.answerLive(CHAT, 'abcde', { allow: true }, ALICE_ID)).toBe(true);
    expect(made.turns.stopWorkers('chat0000002')).toBe(false);
    await tick();
    expect(child.sent.slice(1)).toEqual([{ t: 'stop-workers' }, { t: 'answer', id: 'abcde', allow: true }]);
  });

  test('stop worker reaches the session for one of its live workers only, by that worker id', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    expect(made.turns.stopWorkers(CHAT, worker.id)).toBe(false);
    child.say({ t: 'workers', workers: [worker, { id: 'toolu_other' }] });
    await tick();
    expect(made.turns.stopWorkers(CHAT, 'toolu_unknown')).toBe(false);
    expect(made.turns.stopWorkers(CHAT, worker.id)).toBe(true);
    await tick();
    expect(child.sent.slice(1)).toEqual([{ t: 'stop-worker', id: worker.id }]);
  });

  test('when the box already answers its most chats, a message to a session that only waits on workers waits for a place, then goes in', async () => {
    const made = fresh();
    startTurn(made, 1);
    answer(only(made.children), 'msg00000001', 'Started.');
    await until(() => made.turns.runningCount() === 0);
    for (let i = 2; i <= RUNNING_MAX + 1; i += 1) startTurn(made, i, `chat000000${String(i)}`);
    await tick(20);
    expect(send(made, 'msg00000026', 'status?')).toEqual({ queued: true });
    for (let i = 0; i < CHAT_QUEUE_MAX - 1; i += 1) send(made, `msgq${String(i).padStart(7, '0')}`, 'more');
    expect(() => send(made, 'msgqoverfull', 'too many')).toThrow(`${String(CHAT_QUEUE_MAX)} messages waiting`);
    expect(only(made.children).sent).toHaveLength(1);
    answer(only(made.children, 1), 'msg00000002', 'Other chat done.');
    await until(() => only(made.children).sent.length > 1);
    expect(only(made.children).sent[1]).toMatchObject({ t: 'turn', id: 'msg00000026' });
    expect(only(made.children).sent).toHaveLength(CHAT_QUEUE_MAX + 1);
  });

  test('a session open for its longest time is asked to end with a note, then ended if it does not', async () => {
    const made = fresh({ liveMaxMs: 20 });
    startTurn(made, 1);
    await tick(40);
    expect(only(made.children).sent.at(-1)).toMatchObject({ t: 'end', note: expect.stringContaining('after 24 hours') });
    await tick(60);
    expect(made.signals.map((s) => s.signal)).toContain('SIGTERM');
  });

  test("a worker's result saves the reply that started it again, with every part it had, files included", async () => {
    const file = { id: 'file0000001', name: 'a.png', type: 'image/png', size: 3 };
    const made = fresh({ share: () => Promise.resolve(file) });
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'part', r: 'msg00000001', n: 0, part: { type: 'tool', id: 'toolu_s', name: 'mcp__chat__share_file', input: '', result: null, ok: null } });
    child.say({ t: 'share', r: 'msg00000001', n: 1, path: '/home/agent/a.png', name: 'a.png', type: 'image/png' });
    child.say({ t: 'part', r: 'msg00000001', n: 2, part: { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: null, ok: null } });
    child.say({ t: 'part', r: 'msg00000001', n: 3, part: { type: 'text', text: 'Started.' } });
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null });
    await until(() => made.posted.length === 1);
    child.say({ t: 'revise', r: 'msg00000001', n: 2, part: { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: 'Moved 42 rows.', ok: true } });
    child.say({ t: 'revise', r: 'msg00000001', n: 3, part: { type: 'tool', id: 'nope', name: 'Agent', input: '', result: 'x', ok: true } });
    await until(() => made.posted.length === 2);
    await tick(30);
    expect(made.posted).toHaveLength(2);
    expect(made.posted[1]?.reply.parts).toEqual([
      { type: 'tool', id: 'toolu_s', name: 'mcp__chat__share_file', input: '', result: null, ok: null },
      { type: 'file', file },
      { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: 'Moved 42 rows.', ok: true },
      { type: 'text', text: 'Started.' },
    ]);
    expect(made.posted[1]?.reply.ms).toBe(made.posted[0]?.reply.ms ?? -1);
  });

  test('a save of the revised reply waits for the first save, so an older body never lands last', async () => {
    const made = fresh();
    made.fail.posts = 2;
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'part', r: 'msg00000001', n: 0, part: { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: null, ok: null } });
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null });
    child.say({ t: 'revise', r: 'msg00000001', n: 0, part: { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: 'Moved 42 rows.', ok: true } });
    await until(() => made.posted.length === 2);
    expect(made.posted.map((saved) => (saved.reply.parts[0]?.type === 'tool' ? saved.reply.parts[0].result : 'x'))).toEqual(['Moved 42 rows.', 'Moved 42 rows.']);
  });

  test("a worker's approval in a post stays in the chat: never on the agent's Home, and only a ticket of that chat answers it", async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    answer(child, 'msg00000001', 'Started.');
    child.say({ t: 'post', r: POST });
    child.say({ t: 'ask', id: 'abcde', of: ['msg00000001'] });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'approval', id: 'abcde', tool: 'Bash', input: '{"command":"touch x"}', state: 'waiting' } });
    await until(() => made.turns.find(POST) !== undefined);
    await tick(20);
    expect(pendingPrompts()).toEqual([]);
    expect(await answerPrompt('abcde', 'allow', 'page')).toBeUndefined();
    expect(made.turns.answerLive('chat0000002', 'abcde', { allow: true }, ALICE_ID)).toBe(false);
    expect(() => made.turns.answerLive(CHAT, 'abcde', { allow: true }, 'user_01BOB')).toThrow('Only the person this approval works for');
    expect(child.sent.some((line) => line.t === 'answer')).toBe(false);
    expect(made.turns.answerLive(CHAT, 'abcde', { allow: true }, ALICE_ID)).toBe(true);
    expect(child.sent.at(-1)).toEqual({ t: 'answer', id: 'abcde', allow: true });
  });

  test('a post over the hourly limit is gathered and saved later, never dropped', async () => {
    let refusals = 1;
    const kept: unknown[] = [];
    const followUp = (saved: unknown): Promise<void> => {
      if (refusals > 0) {
        refusals -= 1;
        return Promise.reject(new Error('post limit'));
      }
      kept.push(saved);
      return Promise.resolve();
    };
    const made = fresh({ holdRetryMs: 30, limited: (err) => err instanceof Error && err.message === 'post limit', followUp });
    startTurn(made, 1);
    const child = only(made.children);
    answer(child, 'msg00000001', 'Started.');
    child.say({ t: 'post', r: POST });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'text', text: 'Worker one done.' } });
    child.say({ t: 'done', r: POST, state: 'done', error: null });
    await until(() => kept.length === 1);
    expect(kept[0]).toMatchObject({ chat: CHAT, after: 'msg00000001', reply: { parts: [{ type: 'text', text: expect.stringContaining('Metro gathered them here') }, { type: 'text', text: 'Worker one done.' }] } });
  });

  test('a chat that metro.box says is gone ends its session, workers and all', async () => {
    const made = fresh();
    made.fail.posts = 1;
    made.fail.refused = true;
    made.fail.gone = true;
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    answer(child, 'msg00000001', 'Started.');
    await until(() => child.sent.some((line) => line.t === 'end'));
    expect(child.sent.at(-1)).toEqual({ t: 'end' });
  });

  test('closing for a restart keeps retrying the note within its window, and logs what metro.box never took', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    answer(child, 'msg00000001', 'Started.');
    await until(() => made.posted.length === 1);
    made.fail.followUps = 2;
    const closing = made.turns.closeAll('Metro restarted on this server.', 2_000);
    child.say({ t: 'post', r: POST });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'text', text: 'Metro restarted on this server.' } });
    child.say({ t: 'done', r: POST, state: 'done', error: null });
    child.exit(0);
    await closing;
    expect(made.followed).toHaveLength(1);
  });

  test('a chat counts as working for a reply, a background command, a waiting message and an unsaved reply, never for a quiet kept session', async () => {
    let save: () => void = () => undefined;
    const made = fresh({ post: () => new Promise((resolve) => { save = resolve; }) });
    expect(made.turns.workingCount()).toBe(0);
    startTurn(made, 1);
    const child = only(made.children);
    expect(made.turns.workingCount()).toBe(1);
    child.say({ t: 'shells', count: 1 });
    answer(child, 'msg00000001', 'Started.');
    await until(() => made.turns.runningCount() === 0);
    expect(made.turns.workingCount()).toBe(2);
    save();
    await until(() => made.turns.workingCount() === 1);
    made.turns.hold({ id: 'msg00000002', chat: CHAT, author: ALICE_ID, prompt: 'and this?', from: ALICE });
    expect(made.turns.workingCount()).toBeGreaterThanOrEqual(1);
    answer(child, 'msg00000002', 'Two.');
    await until(() => made.turns.runningCount() === 0);
    save();
    child.say({ t: 'shells', count: 0 });
    await until(() => made.turns.workingCount() === 0);
    expect(made.turns.liveCount()).toBe(1);
  });

  test('closing every chat for a restart tells each session why, then waits for it to go', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = only(made.children);
    child.say({ t: 'workers', workers: [worker] });
    answer(child, 'msg00000001', 'Started.');
    await tick(20);
    expect(made.turns.workingCount()).toBe(1);
    const closing = made.turns.closeAll('Metro restarted on this server.', 2_000);
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'end', note: 'Metro restarted on this server.' });
    child.say({ t: 'post', r: POST });
    child.say({ t: 'part', r: POST, n: 0, part: { type: 'text', text: 'Metro restarted on this server.' } });
    child.say({ t: 'done', r: POST, state: 'done', error: null });
    child.exit(0);
    await closing;
    expect(made.followed.map((saved) => saved.reply.parts)).toEqual([[{ type: 'text', text: 'Metro restarted on this server.' }]]);
    expect(made.turns.liveCount()).toBe(0);
  });
});
