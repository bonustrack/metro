import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { KEPT_MAX } from '../src/chat/kept.ts';
import type { TurnInput } from '../src/chat/queue.ts';
import { LIVE_MAX } from '../src/chat/turns.ts';
import { ALICE, ALICE_ID, only, rig as makeRig, tick, until, type FakeChild, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const SESSION = 'a7fb5be2-f586-40cd-a384-7121b757f759';
const BOB = { name: 'Bob', email: 'bob@example.com' };
const worker = { id: 'toolu_w1', worker: 'a1eb51501f16ba370', steps: 2, now: 'Bash ls' };

const rigs: Rig[] = [];
const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

const input = (n: number, over: Partial<TurnInput> = {}): TurnInput => ({ id: `msg0000000${String(n)}`, chat: CHAT, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE, ...over });

const last = (made: Rig): FakeChild => only(made.children, made.children.length - 1);

function answer(child: FakeChild, r: string): void {
  child.say({ t: 'part', r, n: 0, part: { type: 'text', text: 'Done.' } });
  child.say({ t: 'done', r, state: 'done', error: null });
}

async function kept(made: Rig, n = 1, chat = CHAT): Promise<FakeChild> {
  const first = input(n, { chat });
  made.turns.start(first);
  const child = last(made);
  child.say({ t: 'took', r: first.id });
  child.say({ t: 'session', id: SESSION });
  answer(child, first.id);
  child.say({ t: 'idle' });
  await tick(20);
  return child;
}

const ended = (child: FakeChild): boolean => child.sent.some((line) => line.t === 'end');

describe("a chat's session is kept after its reply, for the next message of the same person", () => {
  test('the same person with the same choice goes into the kept session at once, with no new process and no resume', async () => {
    const made = fresh();
    const child = await kept(made);
    expect(ended(child)).toBe(false);
    expect(made.turns.start(input(2))).toEqual({ queued: false });
    await tick();
    expect(made.children).toHaveLength(1);
    expect(child.sent[1]).toEqual({ t: 'turn', id: 'msg00000002', prompt: 'prompt 2', from: ALICE });
    child.say({ t: 'took', r: 'msg00000002' });
    answer(child, 'msg00000002');
    await until(() => made.posted.length === 2);
    expect(made.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
  });

  const others: [string, Partial<TurnInput>][] = [
    ['another person', { author: 'user_01BOB', from: BOB }],
    ['the same person as a guest', { from: { ...ALICE, guest: true } }],
    ['the same person now an admin', { from: { ...ALICE, admin: true } }],
    ['another effort', { effort: 'high' }],
    ['another model', { model: { connection: 'conn0000001', model: 'claude-opus-5-5' } }],
  ];
  for (const [what, over] of others) {
    test(`${what} ends the kept session, and a new one resumes the conversation for that message`, async () => {
      const made = fresh();
      const child = await kept(made);
      expect(made.turns.start(input(2, over))).toEqual({ queued: true });
      await tick();
      expect(child.sent.at(-1)).toEqual({ t: 'end' });
      expect(made.children).toHaveLength(1);
      child.exit(0);
      await until(() => made.children.length === 2);
      expect(last(made).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002', resume: SESSION, from: over.from ?? ALICE });
      expect(made.turns.askersOf(CHAT)).toEqual([over.author ?? ALICE_ID]);
    });
  }

  test("a change to the agent's model, permissions or instructions ends the kept session before the next message", async () => {
    const stamp = { now: 'a' };
    const made = fresh({ setup: () => stamp.now });
    const child = await kept(made);
    stamp.now = 'b';
    expect(made.turns.start(input(2))).toEqual({ queued: true });
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'end' });
    child.exit(0);
    await until(() => made.children.length === 2);
    expect(last(made).sent[0]).toMatchObject({ id: 'msg00000002', resume: SESSION });
  });

  test('a kept session ends when no message comes in its wait, and the next message starts a new one', async () => {
    const made = fresh({ keepMs: 30 });
    const child = await kept(made);
    await until(() => ended(child));
    child.exit(0);
    await until(() => made.turns.liveCount() === 0);
    made.turns.start(input(2));
    expect(last(made).sent[0]).toMatchObject({ id: 'msg00000002', resume: SESSION });
  });

  test('a session too close to its 8 hours is not kept, so it never ends a reply at that cap', async () => {
    const made = fresh({ liveMaxMs: 60_000, turnMaxMs: 55_000, keepMs: 10_000 });
    const child = await kept(made);
    expect(child.sent.at(-1)).toEqual({ t: 'end' });
  });

  test(`at most ${String(KEPT_MAX)} sessions are kept, and the one kept longest ago ends first`, async () => {
    const made = fresh();
    const children: FakeChild[] = [];
    for (let i = 1; i <= KEPT_MAX + 1; i += 1) children.push(await kept(made, i, `chat000000${String(i)}`));
    expect(children.map(ended)).toEqual([true, ...Array.from({ length: KEPT_MAX }, () => false)]);
  });

  test('a kept session gives its place to a new chat, which starts at once', async () => {
    const made = fresh();
    const keptChild = await kept(made, 1, 'chat0000001');
    for (let i = 2; i <= LIVE_MAX; i += 1) {
      made.turns.start(input(i, { chat: `chat000000${String(i)}` }));
      last(made).say({ t: 'workers', workers: [worker] });
      answer(last(made), `msg0000000${String(i)}`);
      await until(() => made.turns.runningCount() === 0);
    }
    expect(made.turns.start(input(LIVE_MAX + 1, { chat: 'chat0000027' }))).toEqual({ queued: false });
    expect(made.children).toHaveLength(LIVE_MAX + 1);
    expect(ended(keptChild)).toBe(true);
    expect(() => made.turns.start(input(LIVE_MAX + 2, { chat: 'chat0000028' }))).toThrow(`keeps ${String(LIVE_MAX)} chats open`);
  });

  test('a message the kept session does not take in time ends with an error, the session is ended, and the next one starts fresh', async () => {
    const made = fresh({ takeMs: 30 });
    const child = await kept(made);
    made.turns.start(input(2));
    await until(() => made.turns.find('msg00000002')?.done === true);
    expect(made.turns.find('msg00000002')?.reply()).toMatchObject({ state: 'error', error: 'The agent could not start this reply.' });
    expect(made.signals.map((sent) => sent.signal)).toContain('SIGTERM');
    child.exit(null);
    await until(() => made.turns.liveCount() === 0);
    made.turns.start(input(3));
    expect(last(made).sent[0]).toMatchObject({ resume: SESSION, messages: [{ prompt: expect.stringContaining('Metro: ') }, { prompt: 'prompt 2', from: ALICE }] });
    expect(last(made).sent[1]).toMatchObject({ id: 'msg00000003' });
  });

  test('a kept session that crashes is gone without an error, and the next message starts a new one', async () => {
    const made = fresh();
    const child = await kept(made);
    child.exit(1);
    await until(() => made.turns.liveCount() === 0);
    made.turns.start(input(2));
    expect(made.children).toHaveLength(2);
    expect(made.posted.map((saved) => saved.reply.state)).toEqual(['done']);
  });

  test('a crash while the kept session answers ends that reply with an error', async () => {
    const made = fresh();
    const child = await kept(made);
    made.turns.start(input(2));
    child.say({ t: 'took', r: 'msg00000002' });
    child.exit(1);
    await until(() => made.turns.find('msg00000002')?.done === true);
    expect(made.turns.find('msg00000002')?.reply()).toMatchObject({ state: 'error', error: 'The agent stopped before it finished this reply.' });
  });

  test('stopping Metro ends the kept sessions too', async () => {
    const made = fresh();
    const child = await kept(made);
    const closing = made.turns.closeAll('Metro stopped on this server.', 2_000);
    await tick();
    expect(child.sent.at(-1)).toEqual({ t: 'end', note: 'Metro stopped on this server.' });
    child.exit(0);
    await closing;
    expect(made.turns.liveCount()).toBe(0);
  });
});
