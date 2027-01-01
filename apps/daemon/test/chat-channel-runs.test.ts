import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatReply } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { runEnd } from '../src/chat/runs.ts';
import { ALICE, ALICE_ID, only, rig, tick, until, type FakeChild, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const AFTER = 'msg00000009';
const BOB_ID = 'user_01BOB';
const HEARD = { name: 'Nova', email: null, text: 'I took the tests.', kind: 'agent' as const };

type Told = Record<string, unknown>;

interface Channel extends Rig {
  told: Told[];
  answers: ((body: Told) => Told)[];
  ends: () => Told[];
}

const open: Rig[] = [];

function channel(over: Parameters<typeof rig>[0] = {}): Channel {
  const told: Told[] = [];
  const answers: ((body: Told) => Told)[] = [];
  const made = rig({
    run: (body) => {
      told.push(body);
      const answer = body.alive === true ? undefined : answers.shift();
      return new Promise((resolve) => { resolve(answer === undefined ? { outcome: 'done' } : answer(body)); });
    },
    ...over,
  });
  open.push(made);
  return Object.assign(made, { told, answers, ends: () => told.filter((body) => body.alive === undefined) });
}

afterEach(async () => {
  for (const made of open.splice(0)) await made.turns.closeAll('test', 0, true);
});

function hear(made: Channel, over: { author?: string; prompt?: string } = {}): string {
  const id = newId();
  made.turns.run({ id, chat: CHAT, author: over.author ?? ALICE_ID, prompt: over.prompt ?? 'what is new', from: ALICE, asides: [], run: { id, after: AFTER } });
  return id;
}

const say = (child: FakeChild, id: string, text: string): void => {
  child.say({ t: 'part', r: id, n: 0, part: { type: 'text', text } });
};

const done = (child: FakeChild, id: string, state = 'done', error: string | null = null): void => {
  child.say({ t: 'done', r: id, state, error });
};

const turnsOf = (child: FakeChild): Told[] => child.sent.filter((line) => line.t === 'turn');

test('an answer to a message nobody addressed to the agent goes to metro.box as the end of its run', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  expect(turnsOf(child)[0]).toMatchObject({ id, prompt: 'what is new', quiet: true });
  expect(turnsOf(child)[0]?.from).toBeUndefined();
  say(child, id, 'The build is red because of the lockfile.');
  done(child, id);
  await until(() => made.ends().length === 1);
  expect(made.ends()[0]).toMatchObject({ chat: CHAT, run: id, reply: { state: 'done', parts: [{ type: 'text', text: 'The build is red because of the lockfile.' }] } });
  expect(made.posted).toEqual([]);
  expect(made.followed).toEqual([]);
});

test('an agent that passes posts nothing and shows nothing', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  say(child, id, '[pass]');
  await tick();
  expect((await made.turns.watchLive(CHAT, -1, 1)).post).toBeNull();
  done(child, id);
  await until(() => made.ends().length === 1);
  expect(made.ends()[0]).toEqual({ chat: CHAT, run: id, pass: true });
});

test('a run is refused while the agent works in the chat, and starts none of its own later', async () => {
  const made = channel();
  made.turns.start({ id: 'msg00000001', chat: CHAT, author: ALICE_ID, prompt: 'hello', from: ALICE });
  expect(() => hear(made)).toThrow('The agent is still working in this chat.');
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  say(child, 'msg00000001', 'Hi.');
  done(child, 'msg00000001');
  await until(() => made.posted.length === 1);
  const id = hear(made);
  await until(() => turnsOf(child).length === 2);
  expect(turnsOf(child)[1]).toMatchObject({ id });
});

test('a message to the agent that comes during a run waits for its end and is answered as always', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  made.turns.start({ id: 'msg00000001', chat: CHAT, author: ALICE_ID, prompt: 'hello', from: ALICE });
  await until(() => turnsOf(child).length === 2);
  say(child, id, '[pass]');
  done(child, id);
  say(child, 'msg00000001', 'Hi.');
  done(child, 'msg00000001');
  await until(() => made.posted.length === 1);
  expect(made.ends()).toEqual([{ chat: CHAT, run: id, pass: true }]);
  expect(made.posted[0]).toMatchObject({ message: 'msg00000001' });
});

test('messages that came while the agent wrote go back to it once with its draft, and it may keep, change or drop it', async () => {
  for (const [text, end] of [['[post]', 'The answer is 4.'], ['The answer is 5.', 'The answer is 5.'], ['[pass]', null]] as const) {
    const made = channel();
    made.answers.push(() => ({ outcome: 'recheck', recheck: { text: 'Metro: your answer is not posted yet.', context: JSON.stringify([{ kind: 'agent', name: 'Bruno', email: null, text: 'The answer is 4.' }]) } }));
    const id = hear(made);
    const child = only(made.children);
    await until(() => turnsOf(child).length === 1);
    say(child, id, 'The answer is 4.');
    done(child, id);
    await until(() => turnsOf(child).length === 2);
    expect(turnsOf(child)[1]).toMatchObject({ id, prompt: 'Metro: your answer is not posted yet.', quiet: true, asides: [{ kind: 'agent', name: 'Bruno' }] });
    say(child, id, text);
    done(child, id);
    await until(() => made.ends().length === 2);
    if (end === null) expect(made.ends()[1]).toEqual({ chat: CHAT, run: id, pass: true });
    else expect(made.ends()[1]).toMatchObject({ run: id, reply: { state: 'done', parts: [{ type: 'text', text: end }] } });
    expect(made.children).toHaveLength(1);
  }
});

test('an agent session that dies before the end of a run says so, so metro.box starts it again', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  say(child, id, 'I was about to say');
  child.exit(1);
  await until(() => made.ends().length === 1);
  expect(made.ends()[0]).toEqual({ chat: CHAT, run: id, failed: true });
});

test('a run cut by a restart is said failed also when the session ends it as stopped', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  const closing = made.turns.closeAll('Metro restarts', 1000);
  say(child, id, 'half a sen');
  done(child, id, 'stopped');
  child.exit(0);
  await closing;
  expect(made.ends()).toEqual([{ chat: CHAT, run: id, failed: true }]);
});

test('a draft that waits for its second look is posted as it is when that look fails', async () => {
  const made = channel();
  made.answers.push(() => ({ outcome: 'recheck', recheck: { text: 'look again', context: '[]' } }));
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  say(child, id, 'Done, see #12.');
  done(child, id);
  await until(() => turnsOf(child).length === 2);
  child.exit(1);
  await until(() => made.ends().length === 2);
  expect(made.ends()[1]).toMatchObject({ run: id, reply: { state: 'done', parts: [{ type: 'text', text: 'Done, see #12.' }] } });
});

test('a restarted server does not start a lost run by itself, and answers once the message that waited behind it', async () => {
  const unfinished = join(mkdtempSync(join(tmpdir(), 'metro-runs-')), 'chat-unfinished.json');
  const made = channel({ unfinished, goOnMs: 10 });
  hear(made);
  const alone = channel({ unfinished, goOnMs: 10 });
  alone.turns.restore();
  await tick(60);
  expect(alone.children).toEqual([]);
  made.turns.start({ id: 'msg00000001', chat: CHAT, author: ALICE_ID, prompt: 'and you?', from: ALICE, asides: [HEARD] });
  const next = channel({ unfinished, goOnMs: 10 });
  next.turns.restore();
  await until(() => next.children.length === 1);
  const child = only(next.children);
  await until(() => turnsOf(child).length === 1);
  expect(turnsOf(child)[0]).toMatchObject({ id: 'msg00000001', messages: [{}, { prompt: 'and you?', asides: [HEARD] }] });
  expect(turnsOf(child)[0]?.quiet).toBeUndefined();
  say(child, 'msg00000001', 'Me too.');
  done(child, 'msg00000001');
  child.say({ t: 'idle' });
  await until(() => next.posted.length === 1);
  await tick(60);
  expect(next.posted).toMatchObject([{ message: 'msg00000001', answers: ['msg00000001'] }]);
  expect(turnsOf(child)).toHaveLength(1);
  expect([next.told, next.followed]).toEqual([[], []]);
});

test('Stop all ends the run, what waits behind it and the whole session', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  made.turns.start({ id: 'msg00000001', chat: CHAT, author: ALICE_ID, prompt: 'hello', from: ALICE });
  await until(() => turnsOf(child).length === 2);
  expect(made.turns.stopAll(CHAT)).toBe(true);
  await until(() => child.sent.some((line) => line.t === 'end'));
  expect(child.sent.some((line) => line.t === 'stop')).toBe(true);
  done(child, id, 'stopped');
  done(child, 'msg00000001', 'stopped');
  child.exit(0);
  await until(() => made.posted.length === 1 && made.ends().length === 1);
  expect(made.ends()[0]).toEqual({ chat: CHAT, run: id, pass: true });
  expect(made.posted[0]).toMatchObject({ message: 'msg00000001', reply: { state: 'stopped' } });
  expect(made.turns.stopAll(CHAT)).toBe(false);
});

test('a run says it is alive, and ends when metro.box no longer keeps it', async () => {
  const beats: Told[] = [];
  const made = channel({ beatMs: 20, refused: () => true, run: (body) => { beats.push(body); return beats.length < 3 ? Promise.resolve({ alive: true }) : Promise.reject(new Error('This turn has ended.')); } });
  const id = hear(made);
  const child = only(made.children);
  await until(() => child.sent.some((line) => line.t === 'stop'));
  expect(beats.slice(0, 3)).toEqual([1, 2, 3].map(() => ({ chat: CHAT, run: id, alive: true })));
});

test('an approval of a run waits in the chat, for the person the run works for', async () => {
  const made = channel();
  const id = hear(made);
  const child = only(made.children);
  await until(() => turnsOf(child).length === 1);
  say(child, id, 'Let me look.');
  child.say({ t: 'ask', id: 'abcde', of: [id] });
  child.say({ t: 'part', r: id, n: 1, part: { type: 'approval', id: 'abcde', tool: 'Bash', input: 'rm -rf build', state: 'waiting' } });
  await until(() => made.turns.askersOf(CHAT).length === 1);
  await tick();
  const live = await made.turns.watchLive(CHAT, -1, 1);
  expect(live.post).toMatchObject({ id, parts: [{ type: 'approval', id: 'abcde' }] });
  expect(() => made.turns.answerLive(CHAT, 'abcde', { allow: true }, BOB_ID)).toThrow();
  expect(made.turns.answerLive(CHAT, 'abcde', { allow: true }, ALICE_ID)).toBe(true);
});

const reply = (text: string, more: Partial<ChatReply> = {}): ChatReply => ({ parts: [{ type: 'text', text }], state: 'done', error: null, ...more });

test('what a run ends as', () => {
  const draft = reply('First.', { ms: 1000, tokens: 10 });
  expect(runEnd(reply('Hello'), null)).toEqual({ reply: reply('Hello') });
  expect(runEnd(reply('[pass] nothing to add'), null)).toEqual({ pass: true });
  expect(runEnd(reply(''), null)).toEqual({ pass: true });
  expect(runEnd(reply('Hel', { state: 'stopped' }), null)).toEqual({ pass: true });
  expect(runEnd(reply('', { state: 'error', error: 'no' }), null)).toEqual({ failed: true });
  expect(runEnd(reply('[post]', { ms: 500, tokens: 5 }), draft)).toEqual({ reply: { ...draft, ms: 1500, tokens: 15 } });
  expect(runEnd(reply('', { state: 'error', error: 'no' }), draft)).toEqual({ reply: draft });
  expect(runEnd(reply('Second.'), draft)).toMatchObject({ reply: { parts: [{ type: 'text', text: 'Second.' }] } });
});
