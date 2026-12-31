import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { ApiError } from '@metro-labs/http/api-error';
import { RUNNING_MAX } from '../src/chat/turns.ts';
import { NOT_ASKER } from '../src/chat/askers.ts';
import { ALICE, ALICE_ID, only, rig as makeRig, startTurn as start, tick, type Rig } from './chat-rig.ts';

const rigs: Rig[] = [];
const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

test('private replies are available locally without delivery and disappear on close', async () => {
  const made = fresh();
  const chat = 'chat0000001';
  const id = 'msg00000001';
  made.turns.start({ chat, id, author: ALICE_ID, prompt: 'hello', from: { name: 'Alice', email: 'alice@example.com' }, ephemeral: true });
  const child = only(made.children);
  child.say({ t: 'part', r: id, n: 0, part: { type: 'text', text: 'private' } });
  child.say({ t: 'done', r: id, state: 'done', error: null });
  await tick(40);
  expect(child.sent[0]).toMatchObject({ ephemeral: true, resume: null });
  expect(made.turns.find(id)?.done).toBe(true);
  expect(made.posted).toEqual([]);
  expect(made.followed).toEqual([]);
  made.turns.closeEphemeral(chat);
  expect(made.turns.find(id)).toBeUndefined();
});

describe('a chat permission prompt', () => {
  test('is answered only by a person the prompt works for, and a prompt Metro cannot tie to people by anyone with a ticket of the chat, as before', async () => {
    const made = fresh();
    const turn = start(made, 1);
    made.turns.start({ id: 'msg00000002', chat: 'chat0000001', author: 'user_01BOB', prompt: 'mine', from: { name: 'Bob', email: 'bob@example.com' } });
    const child = only(made.children);
    child.say({ t: 'ask', id: 'abcde', of: ['msg00000001'] });
    child.say({ t: 'ask', id: 'bcdef', of: ['msg00000001', 'msg00000002'] });
    child.say({ t: 'ask', id: 'cdefg', of: ['msg00000001', 'msg09999999'] });
    child.say({ t: 'ask', id: 'defgh', of: [] });
    await tick();
    const refused = (approval: string, user: string): unknown => {
      try {
        made.turns.answer(turn.id, approval, { allow: true }, user);
        return null;
      } catch (err) {
        return err instanceof ApiError ? [err.status, err.message] : err;
      }
    };
    expect(refused('abcde', 'user_01BOB')).toEqual([403, NOT_ASKER]);
    expect(made.turns.answerLive('chat0000001', 'bcdef', { allow: false }, 'user_01BOB')).toBe(true);
    expect(made.turns.answer(turn.id, 'abcde', { allow: true }, ALICE_ID)).toBe(true);
    for (const approval of ['cdefg', 'defgh', 'efghk']) expect(refused(approval, 'user_01CAROL')).toBeNull();
    await tick();
    expect(child.sent.filter((line) => line.t === 'answer').map((line) => line.id)).toEqual(['bcdef', 'abcde', 'cdefg', 'defgh', 'efghk']);
    expect(made.turns.answerLive('chat0000002', 'abcde', { allow: true }, ALICE_ID)).toBe(false);
  });
});

describe('the people a chat session works for', () => {
  test('are the authors of its running replies, of the replies whose workers still run, and of its last message', async () => {
    const made = fresh();
    start(made, 1);
    expect(made.turns.askersOf('chat0000001')).toEqual([ALICE_ID]);
    made.turns.start({ id: 'msg00000002', chat: 'chat0000001', author: 'user_01BOB', prompt: 'mine', from: { name: 'Bob', email: 'bob@example.com' } });
    expect(made.turns.askersOf('chat0000001')).toEqual(['user_01BOB', ALICE_ID]);
    const child = only(made.children);
    const worker = { type: 'tool', id: 'toolu_w1', name: 'Agent', input: '', result: null, ok: null };
    child.say({ t: 'part', r: 'msg00000001', n: 0, part: worker });
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null });
    child.say({ t: 'done', r: 'msg00000002', state: 'done', error: null });
    await tick(40);
    expect(made.turns.askersOf('chat0000001')).toEqual(['user_01BOB', ALICE_ID]);
    child.say({ t: 'revise', r: 'msg00000001', n: 0, part: { ...worker, result: 'Done.', ok: true } });
    await tick(40);
    expect(made.turns.askersOf('chat0000001')).toEqual(['user_01BOB']);
    expect(made.turns.askersOf('chat0000002')).toEqual([]);
  });
});

describe('a chat turn on the box', () => {
  test('sends the message to metro chat, builds the reply from its lines, keeps the session and saves the reply once', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    await tick();
    expect(child.sent[0]).toEqual({ t: 'turn', id: 'msg00000001', prompt: 'prompt 1', from: { name: 'Alice', email: 'alice@example.com' }, chat: 'chat0000001', resume: null, stream: expect.any(String) });
    child.say({ t: 'session', id: 'a7fb5be2-f586-40cd-a384-7121b757f759' });
    child.say({ t: 'part', n: 0, part: { type: 'text', text: 'Hi' } });
    child.say({ t: 'delta', n: 0, d: ' Alice' });
    child.stdout.write('not json\n');
    child.say({ t: 'done', state: 'done', error: null });
    await tick();
    child.exit(0);
    await tick(40);
    expect(turn.view(0).events.map((e) => e.t)).toEqual(['part', 'delta', 'done']);
    expect(made.posted).toEqual([{ chat: 'chat0000001', message: 'msg00000001', answers: ['msg00000001'], reply: { parts: [{ type: 'text', text: 'Hi Alice' }], state: 'done', error: null, ms: expect.any(Number) } }]);
    expect(turn.view(0).delivery).toBe('saved');
    expect(made.sessions.kept.get('chat0000001')).toBe('a7fb5be2-f586-40cd-a384-7121b757f759');
    start(made, 2);
    await tick();
    expect(only(made.children, 1).sent[0]).toEqual({ t: 'turn', id: 'msg00000002', prompt: 'prompt 2', from: { name: 'Alice', email: 'alice@example.com' }, chat: 'chat0000001', resume: 'a7fb5be2-f586-40cd-a384-7121b757f759', stream: expect.any(String) });
  });

  test('answers one turn per chat at a time, and at most a few chats at once', () => {
    const made = fresh();
    start(made, 1);
    expect(made.turns.start({ id: 'msg00000002', chat: 'chat0000001', author: 'user_01ALICE', prompt: 'b', from: { name: 'Alice', email: 'alice@example.com' } })).toEqual({ queued: true });
    expect(made.children).toHaveLength(1);
    for (let i = 2; i <= RUNNING_MAX; i += 1) start(made, i + 2, `chat000000${String(i)}`);
    expect(made.children).toHaveLength(24);
    expect(() => start(made, 27, 'chat0000025')).toThrow('already answering 24 chats');
  });

  test('a box that cannot start the process refuses before anything is kept', () => {
    const made = fresh({ spawn: () => { throw new ApiError('no agent user', 409); } });
    expect(() => start(made, 1)).toThrow('no agent user');
    expect(made.turns.find('msg00000001')).toBeUndefined();
  });

  test('stop and an approval answer reach the process, and a process that dies early ends the reply as stopped', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.say({ t: 'ask', id: 'abcde', of: ['msg00000001'] });
    child.say({ t: 'part', n: 0, part: { type: 'approval', id: 'abcde', tool: 'Bash', input: '{}', state: 'waiting' } });
    await tick();
    expect(made.turns.answer(turn.id, 'abcde', { allow: true }, ALICE_ID)).toBe(true);
    expect(made.turns.stop(turn.id)).toBe(true);
    await tick();
    expect(child.sent.slice(1)).toEqual([{ t: 'answer', id: 'abcde', allow: true }, { t: 'stop' }]);
    child.exit(1);
    await tick(40);
    expect(made.posted[0]?.reply.state).toBe('stopped');
    expect(made.posted[0]?.reply.parts[0]).toMatchObject({ type: 'approval', state: 'denied' });
  });

  test('send now reaches the process only for a message that waits behind the current reply, and the reply it interrupts ends as stopped', async () => {
    const made = fresh();
    const turn = start(made, 1);
    start(made, 2);
    const child = only(made.children);
    await tick();
    expect(made.turns.now(turn.id)).toBe(false);
    expect(made.turns.now('msg09999999')).toBe(false);
    expect(made.turns.now('msg00000002')).toBe(true);
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'now', id: 'msg00000002' });
    child.say({ t: 'done', r: 'msg00000001', state: 'stopped', error: null });
    await tick();
    expect(turn.view(0)).toMatchObject({ done: true, state: 'stopped' });
    expect(made.turns.now(turn.id)).toBe(false);
    expect(made.turns.now('msg00000002')).toBe(false);
    expect(child.sent.filter((line) => line.t === 'now')).toHaveLength(1);
    child.exit(0);
    await tick(40);
  });

  test('a turn that does not end after stop gets SIGTERM, then SIGKILL, to the pids it reported, and stays running until it really exits', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.say({ t: 'pid', pid: 900, group: 901 });
    await tick(5);
    made.turns.stop(turn.id);
    await tick(45);
    expect(made.signals).toEqual([{ signal: 'SIGTERM', pids: { pid: 900, group: 901 } }]);
    child.emit('error', new Error('kill EPERM'));
    await tick(80);
    expect(made.signals[0]?.signal).toBe('SIGTERM');
    expect(made.signals.slice(1).map((s) => s.signal)).toEqual(Array.from({ length: made.signals.length - 1 }, () => 'SIGKILL'));
    expect(made.signals.length).toBeGreaterThanOrEqual(3);
    expect(turn.done).toBe(false);
    expect(made.turns.start({ id: 'msg00000002', chat: 'chat0000001', author: 'user_01ALICE', prompt: 'next', from: { name: 'Alice', email: 'alice@example.com' } })).toEqual({ queued: true });
    expect(made.children).toHaveLength(1);
    child.exit(null);
    await tick(20);
    expect(turn.view(0)).toMatchObject({ done: true, state: 'stopped' });
    expect(made.children).toHaveLength(2);
    expect(only(made.children, 1).sent[0]).toMatchObject({ t: 'turn', prompt: 'next' });
  });

  test('the turn cap ends in signals, never in a freed chat, and a reply that is done is saved while its session lives on unsignalled', async () => {
    const capped = fresh({ turnMaxMs: 20 });
    start(capped, 1);
    await tick(70);
    expect(only(capped.children).sent.at(-1)).toEqual({ t: 'stop' });
    expect(capped.signals.map((s) => s.signal)).toContain('SIGTERM');
    const lingering = fresh();
    const turn = start(lingering, 1);
    only(lingering.children).say({ t: 'done', state: 'done', error: null });
    await tick(45);
    expect(turn.done).toBe(true);
    expect(lingering.signals).toEqual([]);
    expect(lingering.posted).toHaveLength(1);
  });

  test('a persistent reply runs past the turn cap, up to the 24 hours of its session', async () => {
    const made = fresh({ turnMaxMs: 20 });
    made.turns.start({ id: 'msg00000001', chat: 'chat0000001', author: ALICE_ID, prompt: 'go', from: ALICE, effort: 'persistent' });
    await tick(70);
    expect(only(made.children).sent.at(-1)).toMatchObject({ t: 'turn' });
    expect(made.signals).toEqual([]);
  });

  test('a process that cannot start ends the reply, and a signal error alone never does', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.pid = undefined;
    child.emit('error', new Error('spawn sudo ENOENT'));
    await tick();
    expect(turn.view(0)).toMatchObject({ done: true, state: 'error', error: 'The agent could not start this reply.' });
  });

  test('a process that exited while something still holds its output is killed with its group before its session is gone', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.say({ t: 'pid', pid: 900, group: 901 });
    child.say({ t: 'done', state: 'done', error: null });
    await tick(5);
    child.emit('exit', 0);
    await tick(10);
    expect(turn.view(0).delivery).toBe('saved');
    expect(made.turns.liveCount()).toBe(1);
    await tick(40);
    expect(made.signals).toEqual([{ signal: 'SIGKILL', pids: { pid: 900, group: 901 } }]);
    expect(made.turns.liveCount()).toBe(0);
  });

  test('lines written right before the process exits are kept, even when the exit is seen first', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.emit('exit', 0);
    child.say({ t: 'part', n: 0, part: { type: 'text', text: 'last words' } });
    child.say({ t: 'done', state: 'done', error: null });
    child.stdout.end();
    await tick();
    expect(turn.view(0)).toMatchObject({ done: true, state: 'done' });
    expect(made.posted[0]?.reply.parts).toEqual([{ type: 'text', text: 'last words' }]);
  });

  test('an over-long line is dropped alone, a refused part keeps the later parts in place, and only a newline ends a line', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const child = only(made.children);
    child.stdout.write(`${JSON.stringify({ t: 'part', n: 0, part: { type: 'text', text: 'x'.repeat(2 * 1024 * 1024) } })}\n`);
    child.say({ t: 'part', n: 0, part: { type: 'tool', id: 'call|1', name: 'bad name', input: '' } });
    child.say({ t: 'part', n: 1, part: { type: 'text', text: 'a\u2028b\u2029c' } });
    child.say({ t: 'done', state: 'done', error: null, tokens: 48_200 });
    child.exit(0);
    await tick(40);
    expect(turn.reply().parts).toEqual([{ type: 'text', text: '' }, { type: 'text', text: 'a\u2028b\u2029c' }]);
    expect(turn.reply().tokens).toBe(48_200);
    expect(turn.view(0).tokens).toBe(48_200);
  });
});

describe('saving the reply on metro.box', () => {
  test('is retried with a growing pause for about ten minutes, then reported as not saved', async () => {
    const made = fresh();
    made.fail.posts = 1_000;
    const turn = start(made, 1);
    const began = made.clock.at;
    only(made.children).exit(1);
    await tick(60);
    expect(turn.view(0)).toMatchObject({ done: true, state: 'error', delivery: 'failed' });
    expect(made.clock.at - began).toBeGreaterThan(9 * 60_000);
    expect(made.clock.at - began).toBeLessThanOrEqual(10 * 60_000);
    expect(1_000 - made.fail.posts).toBeGreaterThan(5);
  });

  test('a refusal that cannot change is not retried', async () => {
    const made = fresh();
    made.fail.posts = 1_000;
    made.fail.refused = true;
    const turn = start(made, 1);
    only(made.children).exit(1);
    await tick(40);
    expect(turn.view(0).delivery).toBe('failed');
    expect(made.fail.posts).toBe(999);
  });

  test('a turn is kept while it is being saved, and the same message is saved again, never run again', async () => {
    const made = fresh();
    made.fail.posts = 1_000;
    const turn = start(made, 1);
    only(made.children).say({ t: 'part', n: 0, part: { type: 'text', text: 'done once' } });
    only(made.children).say({ t: 'done', state: 'done', error: null });
    only(made.children).exit(0);
    await tick(60);
    expect(turn.view(0).delivery).toBe('failed');
    made.fail.posts = 0;
    expect(start(made, 1)).toBe(turn);
    await tick(20);
    expect(made.children).toHaveLength(1);
    expect(turn.view(0).delivery).toBe('saved');
    expect(made.posted).toEqual([{ chat: 'chat0000001', message: 'msg00000001', answers: ['msg00000001'], reply: expect.objectContaining({ parts: [{ type: 'text', text: 'done once' }], state: 'done' }) }]);
    made.clock.at += 11 * 60_000;
    expect(made.turns.find('msg00000001')).toBeUndefined();
  });

  test('a long poll wakes on the next event', async () => {
    const made = fresh();
    const turn = start(made, 1);
    const waited = turn.changed(0, 5_000);
    only(made.children).say({ t: 'part', n: 0, part: { type: 'text', text: 'Hi' } });
    const started = Date.now();
    await waited;
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(turn.view(0).events).toHaveLength(1);
  });
});

describe('the end of a background job', () => {
  test('reaches only the chat process whose MCP session named that turn stream', async () => {
    const made = fresh();
    start(made, 1);
    start(made, 2, 'chat0000002');
    await tick();
    const [first, second] = [only(made.children), only(made.children, 1)];
    const stream = first.sent[0]?.stream;
    expect(stream).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(second.sent[0]?.stream).not.toBe(stream);
    made.turns.jobEnded(String(stream), { id: 'job-1', status: 0, signal: null, ms: 1200 });
    made.turns.jobEnded('nostream000', { id: 'job-2', status: 1, signal: null, ms: 5 });
    await tick();
    expect(first.sent.filter((line) => line.t === 'job')).toEqual([{ t: 'job', id: 'job-1', status: 0, signal: null, ms: 1200 }]);
    expect(second.sent.filter((line) => line.t === 'job')).toEqual([]);
  });

  test('a chat with a job still running stays open when it goes quiet, and ends once its jobs are done', async () => {
    const live = new Map<string, number>();
    const made = fresh({ liveJobs: (stream) => live.get(stream) ?? 0, keepMs: 0 });
    start(made, 1);
    const child = only(made.children);
    await tick();
    live.set(String(child.sent[0]?.stream), 1);
    child.say({ t: 'done', state: 'done', error: null });
    child.say({ t: 'idle' });
    await tick(40);
    expect(child.sent.some((line) => line.t === 'end')).toBe(false);
    live.clear();
    child.say({ t: 'idle' });
    await tick(40);
    expect(child.sent.some((line) => line.t === 'end')).toBe(true);
  });
});
