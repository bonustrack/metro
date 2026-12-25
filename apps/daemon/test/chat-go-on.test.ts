import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GAVE_UP } from '../src/chat/go-on.ts';
import type { TurnInput } from '../src/chat/queue.ts';
import { ALICE, ALICE_ID, only, rig as makeRig, startTurn, tick, until, type FakeChild, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const BOB = { name: 'Bob', email: 'bob@example.com' };
const rigs: Rig[] = [];

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

function fresh(file?: string): Rig & { file: string } {
  const made = makeRig({ goOnMs: 10, ...(file === undefined ? {} : { unfinished: file }) });
  rigs.push(made);
  if (file !== undefined) return { ...made, file };
  const path = join(made.dir, 'chat-unfinished.json');
  return fresh(path);
}

interface Said {
  prompt: string;
  from?: { name: string };
}

const last = (made: Rig): FakeChild => only(made.children, made.children.length - 1);
const first = (child: FakeChild): Record<string, unknown> => child.sent.find((line) => line.t === 'turn') ?? {};
const said = (line: Record<string, unknown>): Said[] => (line.messages ?? []) as Said[];
const open = (file: string): string[] => (existsSync(file) ? Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { chats: Record<string, unknown> }).chats) : []);

function answer(child: FakeChild, r: unknown, text = 'Done.'): void {
  child.say({ t: 'part', r, n: 0, part: { type: 'text', text } });
  child.say({ t: 'done', r, state: 'done', error: null });
}

async function reborn(made: Rig & { file: string }): Promise<Rig & { file: string }> {
  const next = fresh(made.file);
  next.turns.restore();
  await until(() => next.children.length > 0);
  await until(() => first(last(next)).t === 'turn');
  return next;
}

describe('a chat goes on with its unfinished work by itself', () => {
  test('a message the server died on is answered after the restart, as the reply to that message', async () => {
    const made = fresh();
    startTurn(made, 1);
    expect(open(made.file)).toEqual([CHAT]);
    expect(statSync(made.file).mode & 0o777).toBe(0o600);
    const next = await reborn(made);
    const line = first(last(next));
    expect(line.id).toBe('msg00000001');
    expect(said(line)[0]?.prompt).toStartWith('Metro: ');
    expect(said(line)[0]?.from).toBeUndefined();
    expect(said(line)[1]).toMatchObject({ prompt: 'prompt 1', from: ALICE });
    expect(next.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
    answer(last(next), 'msg00000001');
    last(next).say({ t: 'idle' });
    await until(() => next.posted.length === 1);
    expect(next.posted[0]).toMatchObject({ message: 'msg00000001', answers: ['msg00000001'] });
    await until(() => open(made.file).length === 0);
  });

  test('an answered chat whose workers were cut goes on in a new post for the same person', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = last(made);
    child.say({ t: 'workers', workers: [{ id: 'toolu_1' }] });
    answer(child, 'msg00000001', 'Workers started.');
    await until(() => made.posted.length === 1);
    const next = await reborn(made);
    const line = first(last(next));
    expect(line.id).not.toBe('msg00000001');
    expect(said(line)).toHaveLength(1);
    expect(next.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
    answer(last(next), line.id, 'All finished.');
    await until(() => next.followed.length === 1);
    expect(next.followed[0]).toMatchObject({ after: 'msg00000001', reply: { state: 'done' } });
    expect(next.posted).toHaveLength(0);
  });

  test('a finished chat never starts again', async () => {
    const made = fresh();
    startTurn(made, 1);
    answer(last(made), 'msg00000001');
    last(made).say({ t: 'idle' });
    await until(() => open(made.file).length === 0);
    const next = fresh(made.file);
    next.turns.restore();
    await tick(60);
    expect(next.children).toHaveLength(0);
  });

  test('a running shell counts as unfinished work', async () => {
    const made = fresh();
    startTurn(made, 1);
    last(made).say({ t: 'shells', count: 1 });
    answer(last(made), 'msg00000001');
    await until(() => made.posted.length === 1);
    const next = await reborn(made);
    expect(said(first(last(next)))).toHaveLength(1);
  });

  test('a restart of Metro keeps the work, a stop by an admin drops it', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = last(made);
    const closing = made.turns.closeAll('Metro restarted.', 1000);
    child.say({ t: 'done', r: 'msg00000001', state: 'stopped', error: null });
    await until(() => made.posted.length === 1);
    child.exit(0);
    await closing;
    const next = await reborn(made);
    const line = first(last(next));
    expect(line.id).not.toBe('msg00000001');
    expect(said(line)[1]).toMatchObject({ prompt: 'prompt 1' });
    const held = next.turns.closeAll('Metro stopped.', 200, true);
    last(next).exit(0);
    await held;
    expect(open(made.file)).toEqual([]);
  });

  test('a session that dies goes on in the same Metro, and stops after three tries in an hour with a plain word', async () => {
    const made = fresh();
    startTurn(made, 1);
    for (let n = 1; n <= 4; n += 1) {
      last(made).exit(137);
      if (n < 4) await until(() => made.children.length === n + 1);
    }
    await until(() => made.followed.some((post) => JSON.stringify(post.reply.parts).includes(GAVE_UP)));
    await tick(50);
    expect(made.children).toHaveLength(4);
    expect(open(made.file)).toEqual([]);
  });

  test('a reply a person stopped never goes on', async () => {
    const made = fresh();
    startTurn(made, 1);
    made.turns.stop('msg00000001');
    expect(open(made.file)).toEqual([]);
    last(made).exit(0);
    await tick(60);
    expect(made.children).toHaveLength(1);
  });

  test('a reply that failed goes on in the live session, unless the person writes first', async () => {
    const made = fresh();
    startTurn(made, 1);
    const child = last(made);
    child.say({ t: 'done', r: 'msg00000001', state: 'error', error: 'upstream went away' });
    await until(() => child.sent.length === 2);
    expect(said(child.sent[1] ?? {}).at(0)?.prompt.includes('ended with an error')).toBe(true);
    expect(made.children).toHaveLength(1);
    const other = fresh();
    startTurn(other, 1);
    last(other).say({ t: 'done', r: 'msg00000001', state: 'error', error: 'upstream went away' });
    await until(() => other.turns.find('msg00000001')?.done === true);
    startTurn(other, 2);
    await tick(60);
    expect(last(other).sent.map((line) => line.id)).toEqual(['msg00000001', 'msg00000002']);
  });

  test("two people's unanswered messages go on apart, each with its own rights", async () => {
    const made = fresh();
    startTurn(made, 1);
    const bobs: TurnInput = { id: 'msg00000002', chat: CHAT, author: 'user_01BOB', prompt: 'prompt 2', from: BOB };
    made.turns.start(bobs);
    const next = await reborn(made);
    await until(() => last(next).sent.length === 2);
    const [alice, bob] = last(next).sent;
    expect([alice?.id, said(alice ?? {}).at(-1)?.from]).toEqual(['msg00000001', ALICE]);
    expect([bob?.id, said(bob ?? {}).at(-1)?.from]).toEqual(['msg00000002', BOB]);
  });

  test('send now on any message a waiting continuation answers hurries that continuation', async () => {
    const made = fresh();
    startTurn(made, 1);
    for (const n of [2, 3]) made.turns.start({ id: `msg0000000${String(n)}`, chat: CHAT, author: 'user_01BOB', prompt: `prompt ${String(n)}`, from: BOB });
    const next = await reborn(made);
    await until(() => last(next).sent.length === 2);
    expect(next.turns.now('msg00000002')).toBe(true);
    await until(() => last(next).sent.length === 3);
    expect(last(next).sent.map((line) => [line.t, line.id])).toEqual([['turn', 'msg00000001'], ['turn', 'msg00000003'], ['now', 'msg00000003']]);
  });

  test('a message sent before the chat went on starts the unfinished work first', async () => {
    const made = fresh();
    startTurn(made, 1);
    const next = fresh(made.file);
    startTurn(next, 2);
    await until(() => last(next).sent.length === 2);
    expect(last(next).sent.map((line) => line.id)).toEqual(['msg00000001', 'msg00000002']);
    expect(next.children).toHaveLength(1);
  });
});
