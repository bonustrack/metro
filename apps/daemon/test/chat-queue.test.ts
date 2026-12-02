import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import type { SavedReply } from '../src/chat/delivery.ts';
import { ChatSessions } from '../src/chat/sessions.ts';
import { ALICE, only, rig as makeRig, startTurn, tick, type Rig } from './chat-rig.ts';

const BOB = { name: 'Bob', email: 'bob@example.com' };
const CHAT = 'chat0000001';
const SESSION = 'a7fb5be2-f586-40cd-a384-7121b757f759';

const rigs: Rig[] = [];
const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

const send = (made: Rig, id: string, prompt: string, from = ALICE, chat = CHAT): { queued: boolean } => made.turns.start({ id, chat, prompt, from });

function finish(made: Rig, at: number, text: string): void {
  const child = only(made.children, at);
  child.say({ t: 'part', n: 0, part: { type: 'text', text } });
  child.say({ t: 'done', state: 'done', error: null });
  child.exit(0);
}

function heldPosts(): { posted: SavedReply[]; release: () => void; post: (saved: SavedReply) => Promise<void> } {
  const posted: SavedReply[] = [];
  let open = false;
  const waiting: (() => void)[] = [];
  const post = async (saved: SavedReply): Promise<void> => {
    if (!open) await new Promise<void>((resolve) => waiting.push(resolve));
    posted.push(saved);
  };
  const release = (): void => {
    open = true;
    for (const resolve of waiting.splice(0)) resolve();
  };
  return { posted, release, post };
}

describe('messages sent while the agent answers', () => {
  test('wait for the reply in progress to be saved, then one turn answers them all, saved as the reply to the last', async () => {
    const held = heldPosts();
    const made = fresh({ post: held.post });
    startTurn(made, 1);
    only(made.children).say({ t: 'session', id: SESSION });
    expect(send(made, 'msg00000002', 'Bob here', BOB)).toEqual({ queued: true });
    expect(send(made, 'msg00000003', 'and me')).toEqual({ queued: true });
    expect(send(made, 'msg00000003', 'and me')).toEqual({ queued: true });
    expect(made.children).toHaveLength(1);
    expect(await made.turns.watch('msg00000001', 0, 10)).toMatchObject({ answers: ['msg00000001'], queued: ['msg00000002', 'msg00000003'] });
    finish(made, 0, 'First answer');
    await tick(40);
    expect(made.children).toHaveLength(1);
    held.release();
    await tick(20);
    expect(held.posted.map((saved) => [saved.message, saved.answers])).toEqual([['msg00000001', ['msg00000001']]]);
    expect(made.children).toHaveLength(2);
    expect(only(made.children, 1).sent[0]).toEqual({ t: 'turn', messages: [{ prompt: 'Bob here', from: BOB }, { prompt: 'and me', from: ALICE }], resume: SESSION });
    const batch = await made.turns.watch('msg00000002', 0, 10);
    expect(batch).toMatchObject({ done: false, answers: ['msg00000002', 'msg00000003'], queued: [] });
    expect(made.turns.find('msg00000002')).toBe(made.turns.find('msg00000003'));
    finish(made, 1, 'Both answered');
    await tick(40);
    expect(held.posted[1]).toEqual({ chat: CHAT, message: 'msg00000003', answers: ['msg00000002', 'msg00000003'], reply: expect.objectContaining({ parts: [{ type: 'text', text: 'Both answered' }], state: 'done' }) });
    expect(made.children).toHaveLength(2);
  });

  test('a single waiting message starts alone, exactly like a message sent to an idle chat', async () => {
    const made = fresh();
    startTurn(made, 1);
    send(made, 'msg00000002', 'just one', BOB);
    finish(made, 0, 'First');
    await tick(40);
    expect(only(made.children, 1).sent[0]).toEqual({ t: 'turn', prompt: 'just one', from: BOB, resume: null });
    expect(await made.turns.watch('msg00000002', 0, 10)).toMatchObject({ answers: ['msg00000002'] });
  });

  test('a watch on a waiting message holds until its turn starts, and shows what waits', async () => {
    const made = fresh();
    startTurn(made, 1);
    send(made, 'msg00000002', 'later');
    const waiting = await made.turns.watch('msg00000002', 0, 10);
    expect(waiting).toEqual({ seq: 0, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: [], queued: ['msg00000002'] });
    const watching = made.turns.watch('msg00000002', 0, 5_000);
    const began = Date.now();
    finish(made, 0, 'First');
    const started = await watching;
    expect(Date.now() - began).toBeLessThan(1_000);
    expect(started).toMatchObject({ done: false, answers: ['msg00000002'], queued: [] });
  });

  test('stop ends the answer in progress and drops what waits, and the stopped reply answers those too, so nothing looks busy', async () => {
    const made = fresh();
    const turn = startTurn(made, 1);
    send(made, 'msg00000002', 'two');
    send(made, 'msg00000003', 'three');
    const watching = made.turns.watch('msg00000002', 0, 5_000);
    expect(made.turns.stop('msg00000003')).toBe(true);
    expect(await watching).toMatchObject({ answers: ['msg00000001', 'msg00000002', 'msg00000003'], queued: [] });
    expect(made.turns.find('msg00000003')).toBe(turn);
    expect(only(made.children).sent.at(-1)).toEqual({ t: 'stop' });
    only(made.children).exit(0);
    await tick(40);
    expect(turn.view(0)).toMatchObject({ done: true, state: 'stopped' });
    expect(made.posted).toEqual([{ chat: CHAT, message: 'msg00000001', answers: ['msg00000001', 'msg00000002', 'msg00000003'], reply: expect.objectContaining({ state: 'stopped' }) }]);
    expect(send(made, 'msg00000002', 'two')).toEqual({ queued: false });
    expect(made.children).toHaveLength(1);
    expect(send(made, 'msg00000004', 'four')).toEqual({ queued: false });
    expect(made.children).toHaveLength(2);
  });

  test('a stop during a turn that answers several messages covers them and what waits behind it', async () => {
    const made = fresh();
    startTurn(made, 1);
    send(made, 'msg00000002', 'two');
    send(made, 'msg00000003', 'three');
    finish(made, 0, 'First');
    await tick(40);
    send(made, 'msg00000004', 'four');
    expect(made.turns.stop('msg00000002')).toBe(true);
    only(made.children, 1).exit(0);
    await tick(40);
    expect(made.posted[1]).toMatchObject({ message: 'msg00000003', answers: ['msg00000002', 'msg00000003', 'msg00000004'], reply: { state: 'stopped' } });
  });

  test('a stop when no answer runs saves a stopped reply of its own for what waits, and a stop on an earlier, finished message stops nothing', async () => {
    const held = heldPosts();
    const made = fresh({ post: held.post });
    startTurn(made, 1);
    finish(made, 0, 'First');
    await tick(40);
    send(made, 'msg00000002', 'two');
    send(made, 'msg00000003', 'three');
    expect(made.turns.stop('msg00000001')).toBe(false);
    expect(made.turns.chatOf('msg00000003')).toBe(CHAT);
    expect(made.turns.stop('msg00000003')).toBe(true);
    held.release();
    await tick(20);
    expect(held.posted.map((saved) => [saved.message, saved.answers, saved.reply.state, saved.reply.parts])).toEqual([
      ['msg00000001', ['msg00000001'], 'done', [{ type: 'text', text: 'First' }]],
      ['msg00000003', ['msg00000002', 'msg00000003'], 'stopped', []],
    ]);
    expect(made.children).toHaveLength(1);
  });

  test('when metro.box refuses the reply because the chat is gone, what waits is dropped; a passing failure still runs it', async () => {
    const gone = fresh();
    Object.assign(gone.fail, { posts: 1, refused: true, gone: true });
    startTurn(gone, 1);
    send(gone, 'msg00000002', 'two');
    finish(gone, 0, 'First');
    await tick(40);
    expect(gone.children).toHaveLength(1);
    expect(gone.turns.chatOf('msg00000002')).toBeNull();
    const refused = fresh();
    Object.assign(refused.fail, { posts: 1, refused: true });
    startTurn(refused, 1);
    send(refused, 'msg00000002', 'two');
    finish(refused, 0, 'First');
    await tick(40);
    expect(refused.children).toHaveLength(2);
    const down = fresh();
    down.fail.posts = 1_000;
    startTurn(down, 1);
    send(down, 'msg00000002', 'two');
    finish(down, 0, 'First');
    await tick(60);
    expect(down.turns.find('msg00000001')?.delivery).toBe('failed');
    expect(down.children).toHaveLength(2);
  });

  test('the turn cap stops the answer only, and what waits then runs', async () => {
    const made = fresh({ turnMaxMs: 20 });
    startTurn(made, 1);
    send(made, 'msg00000002', 'two');
    await tick(40);
    expect(only(made.children).sent.at(-1)).toEqual({ t: 'stop' });
    expect(made.turns.chatOf('msg00000002')).toBe(CHAT);
    only(made.children).exit(0);
    await tick(40);
    expect(only(made.children, 1).sent[0]).toMatchObject({ t: 'turn', prompt: 'two' });
  });

  test(`at most ${String(CHAT_QUEUE_MAX)} messages wait in a chat`, () => {
    const made = fresh();
    startTurn(made, 1);
    for (let i = 0; i < CHAT_QUEUE_MAX; i += 1) send(made, `wait${String(i).padStart(7, '0')}`, `message ${String(i)}`);
    expect(() => send(made, 'one0more000', 'too many')).toThrow(`already has ${String(CHAT_QUEUE_MAX)} messages waiting`);
    expect(send(made, 'wait0000000', 'message 0')).toEqual({ queued: true });
    expect(send(made, 'other000001', 'another chat', ALICE, 'chat0000002')).toEqual({ queued: false });
  });

  test('waiting messages take the next free place when the box already answers its most chats', async () => {
    const held = heldPosts();
    const made = fresh({ post: held.post });
    startTurn(made, 1);
    send(made, 'msg00000002', 'two');
    startTurn(made, 3, 'chat0000003');
    startTurn(made, 4, 'chat0000004');
    expect(() => startTurn(made, 5, 'chat0000005')).toThrow('already answering');
    finish(made, 0, 'First');
    await tick(40);
    startTurn(made, 5, 'chat0000005');
    held.release();
    await tick(20);
    expect(made.children).toHaveLength(4);
    expect(made.turns.chatOf('msg00000002')).toBe(CHAT);
    finish(made, 1, 'Third');
    await tick(40);
    expect(made.children).toHaveLength(5);
    expect(only(made.children, 4).sent[0]).toMatchObject({ prompt: 'two' });
  });

  test('a restart forgets what waits: those messages are unknown, and sending one again runs it', () => {
    const before = fresh();
    startTurn(before, 1);
    send(before, 'msg00000002', 'two');
    const after = fresh({ sessions: new ChatSessions(before.dir) });
    expect(after.turns.chatOf('msg00000002')).toBeNull();
    expect(after.turns.find('msg00000002')).toBeUndefined();
    expect(send(after, 'msg00000002', 'two')).toEqual({ queued: false });
    expect(only(after.children).sent[0]).toMatchObject({ t: 'turn', prompt: 'two' });
  });
});
