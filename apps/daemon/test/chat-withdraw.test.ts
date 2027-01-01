import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { TurnInput } from '../src/chat/queue.ts';
import { RUNNING_MAX, type ChatRunnerDeps } from '../src/chat/turns.ts';
import { ALICE, ALICE_ID, FakeChild, only, rig, startTurn, tick, until, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const BOB = { name: 'Bob', email: 'bob@example.com' };
const BOB_ID = 'user_01BOB';
const POST = 'post0000001';
const NOTE = 'note0000001';
const rigs: Rig[] = [];

afterEach(async () => {
  for (const made of rigs.splice(0)) {
    await made.turns.closeAll('test', 0, true);
    rmSync(made.dir, { recursive: true, force: true });
  }
});

function fresh(over: Partial<ChatRunnerDeps> = {}): Rig {
  const made = rig(over);
  rigs.push(made);
  return made;
}

const msg = (n: number): string => `msg0000000${String(n)}`;
const message = (n: number, over: Partial<TurnInput> = {}): TurnInput => ({ id: msg(n), chat: CHAT, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE, ...over });
const note = (after: string, id = NOTE): TurnInput => ({ id, chat: CHAT, author: ALICE_ID, prompt: '', from: { name: 'Metro', email: null }, goOn: { note: 'A worker ended.', open: [], after, answers: [], covers: [], post: true } });
const withdraw = (made: Rig, n: number, user = ALICE_ID): Promise<boolean> => made.turns.withdraw(msg(n), CHAT, user);
const turnsOf = (child: FakeChild): unknown[] => child.sent.filter((line) => line.t === 'turn').map((line) => line.id);
const drops = (child: FakeChild): unknown[] => child.sent.filter((line) => line.t === 'drop').map((line) => line.id);
const dropped = (child: FakeChild, n: number, ok: boolean): void => { child.say({ t: 'dropped', r: msg(n), ok }); };
const answers = (made: Rig): string[] => made.posted.map((saved) => saved.message);

function say(child: FakeChild, r: string, text = 'Done.'): void {
  child.say({ t: 'part', r, n: 0, part: { type: 'text', text } });
  child.say({ t: 'done', r, state: 'done', error: null });
}

function waiting(made: Rig, ...ns: number[]): FakeChild {
  startTurn(made, 1);
  for (const n of ns) startTurn(made, n);
  return only(made.children);
}

async function taken(made: Rig, child: FakeChild, n: number): Promise<boolean> {
  const before = drops(child).length;
  const asked = withdraw(made, n);
  await until(() => drops(child).length > before);
  dropped(child, n, true);
  return asked;
}

function busy(made: Rig, count = RUNNING_MAX): string[] {
  const chats = Array.from({ length: count }, (_, i) => `chatBusy0${String(i).padStart(2, '0')}`);
  for (const [i, chat] of chats.entries()) made.turns.start({ ...message(1), id: `msgBusy00${String(i).padStart(2, '0')}`, chat });
  return chats;
}

describe('a person takes back a message the agent has not started on', () => {
  test('a message the session holds is asked back, forgotten everywhere and never answered, and the next one still is', async () => {
    const made = fresh();
    const child = waiting(made, 2, 3);
    expect(await taken(made, child, 2)).toBe(true);
    expect(drops(child)).toEqual([msg(2)]);
    expect([made.turns.find(msg(2)), made.turns.chatOf(msg(2))]).toEqual([undefined, null]);
    say(child, msg(1));
    await until(() => made.turns.find(msg(1))?.delivery === 'saved');
    expect(made.turns.runningCount()).toBe(1);
    say(child, msg(3));
    await until(() => made.posted.length === 2);
    expect(answers(made)).toEqual([msg(1), msg(3)]);
    await expect(withdraw(made, 2)).rejects.toMatchObject({ status: 404 });
  });

  test('a message the agent started on stays and is answered', async () => {
    const made = fresh();
    const child = waiting(made, 2);
    const asked = withdraw(made, 2);
    await until(() => drops(child).length === 1);
    say(child, msg(1));
    child.say({ t: 'delta', r: msg(2), n: 0, d: 'Started' });
    dropped(child, 2, false);
    expect(await asked).toBe(false);
    say(child, msg(2));
    await until(() => made.posted.length === 2);
    expect(answers(made)).toEqual([msg(1), msg(2)]);
  });

  test('a reply that ends just before or just after the message is given back keeps its own answer', async () => {
    for (const early of [true, false]) {
      const made = fresh();
      const child = waiting(made, 2);
      const asked = withdraw(made, 2);
      await until(() => drops(child).length === 1);
      if (early) {
        say(child, msg(1));
        await until(() => made.posted.length === 1);
      }
      dropped(child, 2, true);
      if (!early) say(child, msg(1));
      expect(await asked).toBe(true);
      await until(() => made.posted.length === 1);
      await tick();
      expect([answers(made), made.turns.runningCount(), turnsOf(child)]).toEqual([[msg(1)], 0, [msg(1), msg(2)]]);
    }
  });

  test('a message given back once the reply is over leaves its place to a chat that waits, and ends a session that is to change runtime', async () => {
    const other: FakeChild[] = [];
    const runner = { takes: ({ chat, id }: { chat?: string; id?: string }) => (chat === CHAT && id === msg(3) ? { name: 'codex' as const, pick: { connection: 'connCodex01', model: 'gpt-x' } } : null), spawn: () => { const child = new FakeChild(); other.push(child); return child; } };
    for (const moves of [false, true]) {
      const made = fresh({ keepMs: 60_000, ...(moves ? { runner } : {}) });
      const child = waiting(made, 2);
      if (moves) made.turns.start(message(3));
      else {
        busy(made, RUNNING_MAX - 1);
        made.turns.hold(message(3, { chat: 'chat0000002' }));
      }
      const asked = withdraw(made, 2);
      await until(() => drops(child).length === 1);
      say(child, msg(1));
      await until(() => made.posted.length === 1);
      dropped(child, 2, true);
      expect(await asked).toBe(true);
      if (moves) {
        await until(() => child.sent.at(-1)?.t === 'end');
        child.exit(0);
      }
      const started = (): FakeChild | undefined => [...made.children, ...other].find((one) => turnsOf(one).includes(msg(3)));
      await until(() => started() !== undefined);
      expect(started()).not.toBe(child);
    }
  });

  test('the time limit of a message that is gone never stops a later reply', async () => {
    const made = fresh({ turnMaxMs: 600, keepMs: 60_000 });
    const child = waiting(made, 2);
    expect(await taken(made, child, 2)).toBe(true);
    say(child, msg(1));
    await tick(400);
    startTurn(made, 3);
    await tick(300);
    expect(child.sent.map((line) => line.t)).toEqual(['turn', 'turn', 'drop', 'turn']);
  });

  test('the reply in progress and an answered message are refused without asking the session', async () => {
    const made = fresh({ keepMs: 60_000 });
    const child = waiting(made);
    expect(await withdraw(made, 1)).toBe(false);
    say(child, msg(1));
    await until(() => made.posted.length === 1);
    expect(await withdraw(made, 1)).toBe(false);
    expect(drops(child)).toEqual([]);
  });

  test('a message that still waits for a free place leaves the queue at once, and the others keep theirs', async () => {
    const made = fresh();
    const chats = busy(made);
    made.turns.hold(message(1));
    for (const n of [2, 3]) made.turns.start(message(n));
    const watched = made.turns.watch(msg(2), 0, 5000).catch((err: unknown) => err);
    expect(await withdraw(made, 2, BOB_ID)).toBe(false);
    expect(await withdraw(made, 2)).toBe(true);
    expect(await watched).toMatchObject({ status: 404 });
    expect((await made.turns.watch(msg(1), 0, 0)).queued).toEqual([msg(1), msg(3)]);
    say(only(made.children), 'msgBusy0000');
    await until(() => made.children.length === chats.length + 1);
    await until(() => turnsOf(only(made.children, chats.length)).length === 2);
    expect(turnsOf(only(made.children, chats.length))).toEqual([msg(1), msg(3)]);
  });

  test('the only message that waits for a free place leaves nothing to start', async () => {
    const made = fresh();
    const chats = busy(made);
    made.turns.hold(message(1));
    expect(await withdraw(made, 1)).toBe(true);
    say(only(made.children), 'msgBusy0000');
    await until(() => made.posted.length === 1);
    await tick();
    expect(made.children).toHaveLength(chats.length);
  });

  test('who waits on the message hears at once that it is gone', async () => {
    const made = fresh();
    const child = waiting(made, 2);
    const since = Date.now();
    const watched = made.turns.watch(msg(2), 0, 5000);
    expect(await taken(made, child, 2)).toBe(true);
    await watched;
    expect(Date.now() - since).toBeLessThan(2000);
  });
});

describe('two people or two clicks at once', () => {
  test('everybody who asked hears the one answer, and a second answer changes nothing', async () => {
    const made = fresh();
    const child = waiting(made, 2, 3);
    const both = [withdraw(made, 2), withdraw(made, 2)];
    await until(() => drops(child).length === 2);
    dropped(child, 2, true);
    dropped(child, 2, false);
    expect(await Promise.all(both)).toEqual([true, true]);
    say(child, msg(1));
    say(child, msg(3));
    await until(() => made.posted.length === 2);
    expect(answers(made)).toEqual([msg(1), msg(3)]);
  });

  test('two messages are taken back each by its own answer', async () => {
    const made = fresh();
    const child = waiting(made, 2, 3);
    const both = [withdraw(made, 2), withdraw(made, 3)];
    await until(() => drops(child).length === 2);
    dropped(child, 3, true);
    dropped(child, 2, false);
    expect(await Promise.all(both)).toEqual([false, true]);
    expect([made.turns.chatOf(msg(2)), made.turns.chatOf(msg(3))]).toEqual([CHAT, null]);
  });
});

describe('a session that does not answer in time', () => {
  test('means the message stays, and its reply is kept', async () => {
    const made = fresh({ dropMs: 20 });
    const child = waiting(made, 2);
    expect(await withdraw(made, 2)).toBe(false);
    dropped(child, 2, false);
    say(child, msg(1));
    say(child, msg(2));
    await until(() => made.posted.length === 2);
    expect(answers(made)).toEqual([msg(1), msg(2)]);
  });

  test('a message given back too late goes to the agent again, behind the ones it holds, and is answered', async () => {
    const made = fresh({ dropMs: 20 });
    const child = waiting(made, 2, 3);
    expect(await withdraw(made, 2)).toBe(false);
    dropped(child, 2, true);
    await until(() => turnsOf(child).length === 4);
    expect(child.sent.at(-1)).toEqual({ t: 'turn', id: msg(2), prompt: 'prompt 2', from: ALICE });
    say(child, msg(1));
    await until(() => made.posted.length === 1);
    child.say({ t: 'delta', n: 0, d: 'Third' });
    await until(() => made.turns.find(msg(3))?.seq === 1);
    expect(made.turns.find(msg(2))?.seq).toBe(0);
    say(child, msg(3));
    say(child, msg(2));
    await until(() => made.posted.length === 3);
    expect(answers(made)).toEqual([msg(1), msg(3), msg(2)]);
  });

  test('a message handed back can still be taken back', async () => {
    const made = fresh({ dropMs: 20 });
    const child = waiting(made, 2);
    expect(await withdraw(made, 2)).toBe(false);
    dropped(child, 2, true);
    await until(() => turnsOf(child).length === 3);
    expect(await taken(made, child, 2)).toBe(true);
    expect(made.turns.chatOf(msg(2))).toBeNull();
  });

  test('a session that dies before it answers leaves the message to the next session', async () => {
    const made = fresh({ dropMs: 50, goOnMs: 10 });
    const child = waiting(made, 2);
    const asked = withdraw(made, 2);
    await until(() => drops(child).length === 1);
    child.exit(137);
    expect(await asked).toBe(false);
    await until(() => made.children.length === 2);
    await until(() => turnsOf(only(made.children, 1)).length === 1);
    expect(JSON.stringify(only(made.children, 1).sent[0])).toContain('prompt 2');
  });
});

describe('only its author takes a message back, and only a message a person wrote', () => {
  test("another person's message stays, and the session is not even asked", async () => {
    const made = fresh();
    const child = waiting(made);
    made.turns.start(message(2, { author: BOB_ID, from: BOB }));
    expect(await withdraw(made, 2)).toBe(false);
    expect(drops(child)).toEqual([]);
    const asked = withdraw(made, 2, BOB_ID);
    await until(() => drops(child).length === 1);
    dropped(child, 2, true);
    expect(await asked).toBe(true);
  });

  test("a worker's note after the message does not make it the message of the person the worker is for", async () => {
    const made = fresh();
    const child = waiting(made);
    made.turns.start(message(2, { author: BOB_ID, from: BOB }));
    await made.turns.report(note(msg(2)));
    expect(await withdraw(made, 2)).toBe(false);
    expect(drops(child)).toEqual([]);
    const asked = withdraw(made, 2, BOB_ID);
    await until(() => drops(child).length === 1);
    dropped(child, 2, true);
    expect(await asked).toBe(true);
  });

  test('another chat does not hold the message', async () => {
    const made = fresh();
    waiting(made, 2);
    await expect(made.turns.withdraw(msg(2), 'chat0000002', ALICE_ID)).rejects.toMatchObject({ status: 404 });
    await expect(made.turns.withdraw('msg00000009', CHAT, ALICE_ID)).rejects.toMatchObject({ status: 404 });
    expect(made.turns.chatOf(msg(2))).toBe(CHAT);
  });

  test('a message another chat sent, a continuation and a private message are refused, in the session and in the queue', async () => {
    const via = { chat: 'chat0000009', title: 'Other', name: 'Alice' };
    const goOn = { note: 'Go on.', open: [message(3)], after: msg(3), answers: [msg(3)], covers: [msg(3)], post: false };
    const held = fresh();
    const child = waiting(held);
    held.turns.start(message(2, { via }));
    await held.turns.report(message(3, { goOn }));
    const secret = fresh();
    for (const n of [1, 2]) secret.turns.start(message(n, { ephemeral: true }));
    expect(await Promise.all([withdraw(held, 2), withdraw(held, 3), withdraw(secret, 2)])).toEqual([false, false, false]);
    expect([...drops(child), ...drops(only(secret.children))]).toEqual([]);
    const full = fresh();
    busy(full);
    full.turns.hold(message(2, { via }));
    await full.turns.report(message(3, { goOn }));
    expect(await Promise.all([withdraw(full, 2), withdraw(full, 3)])).toEqual([false, false]);
    expect((await full.turns.watch(msg(2), 0, 0)).queued).toEqual([msg(2), msg(3)]);
  });
});

describe('nothing is posted after a message that no longer exists', () => {
  test('a later post of the agent follows the last message that is still there', async () => {
    const made = fresh();
    const child = waiting(made, 2, 3);
    expect(await taken(made, child, 3)).toBe(true);
    child.say({ t: 'post', r: POST });
    say(child, POST);
    await until(() => made.followed.length === 1);
    expect(await taken(made, child, 2)).toBe(true);
    child.say({ t: 'post', r: 'post0000002' });
    say(child, 'post0000002');
    await until(() => made.followed.length === 2);
    expect(made.followed.map((post) => post.after)).toEqual([msg(2), msg(1)]);
    expect(made.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
  });

  test('a later post follows an answered message when nothing else waits', async () => {
    const made = fresh();
    const child = waiting(made);
    say(child, msg(1));
    await until(() => made.posted.length === 1);
    await made.turns.report(note(msg(1)));
    made.turns.start(message(2));
    expect(await taken(made, child, 2)).toBe(true);
    say(child, NOTE);
    child.say({ t: 'post', r: POST });
    say(child, POST);
    await until(() => made.followed.length === 2);
    expect(made.followed.map((post) => post.after)).toEqual([msg(1), msg(1)]);
  });

  test('a post follows what the agent was asked last, even when that goes on with an older message', async () => {
    const made = fresh();
    const child = waiting(made, 2);
    await made.turns.report(note(msg(1)));
    child.say({ t: 'post', r: POST });
    say(child, POST);
    await until(() => made.followed.length === 1);
    expect(made.followed[0]?.after).toBe(msg(1));
  });

  test("a post that is open and a worker's note that waits move to the message before", async () => {
    const made = fresh();
    const child = waiting(made, 2);
    child.say({ t: 'post', r: POST });
    await until(() => made.turns.find(POST) !== undefined);
    await made.turns.report(note(msg(2)));
    expect(await taken(made, child, 2)).toBe(true);
    for (const r of [POST, msg(1), NOTE]) say(child, r);
    await until(() => made.followed.length === 2);
    expect(made.followed.map((post) => [post.id, post.after])).toEqual([[POST, msg(1)], [NOTE, msg(1)]]);
  });

  test('a post metro.box has not taken yet is saved after the message before', async () => {
    const pauses: (() => void)[] = [];
    const made = fresh({ pause: () => new Promise((resolve) => { pauses.push(resolve); }) });
    made.fail.followUps = 1;
    const child = waiting(made, 2);
    child.say({ t: 'post', r: POST });
    say(child, POST);
    await until(() => pauses.length === 1);
    expect(await taken(made, child, 2)).toBe(true);
    for (const go of pauses) go();
    await until(() => made.followed.length === 1);
    expect(made.followed[0]?.after).toBe(msg(1));
  });

  test('posts Metro gathers for the next hour move to the message before', async () => {
    let limited = true;
    const made = fresh({ limited: () => limited, holdRetryMs: 30 });
    made.fail.followUps = 1;
    const child = waiting(made, 2);
    child.say({ t: 'post', r: POST });
    say(child, POST, 'Half done.');
    await until(() => made.turns.find(POST)?.delivery === 'failed');
    expect(await taken(made, child, 2)).toBe(true);
    limited = false;
    await until(() => made.followed.length === 1);
    expect(made.followed[0]).toMatchObject({ after: msg(1), reply: { state: 'done' } });
    expect(JSON.stringify(made.followed[0]?.reply.parts)).toContain('Half done.');
  });

  test('a note behind the message in the queue of a session that ends moves to the message before', async () => {
    const made = fresh();
    const child = waiting(made);
    made.turns.stopAll(CHAT);
    made.turns.start(message(2));
    await made.turns.report(note(msg(2)));
    expect(await withdraw(made, 2)).toBe(true);
    child.exit(0);
    await until(() => made.children.length === 2);
    await until(() => turnsOf(only(made.children, 1)).length === 1);
    say(only(made.children, 1), NOTE);
    await until(() => made.followed.length === 1);
    expect(made.followed[0]).toMatchObject({ id: NOTE, after: msg(1) });
  });
});

describe('after a restart', () => {
  const kept = (file: string): { last?: { id: string }; open?: { input: { id: string } }[] } | undefined =>
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { chats: Record<string, { last: { id: string }; open: { input: { id: string } }[] }> }).chats[CHAT] : undefined;

  function stored(): Rig & { file: string } {
    const made = fresh({ dropMs: 50 });
    const file = join(made.dir, 'unfinished.json');
    return { ...fresh({ unfinished: file, goOnMs: 10 }), file };
  }

  test('a message taken back is never answered, and the others are', async () => {
    const made = stored();
    const child = waiting(made, 2, 3);
    expect(await taken(made, child, 3)).toBe(true);
    expect([kept(made.file)?.last?.id, kept(made.file)?.open?.map((one) => one.input.id)]).toEqual([msg(2), [msg(1), msg(2)]]);
    const next = fresh({ unfinished: made.file, goOnMs: 10 });
    next.turns.restore();
    await until(() => next.children.length === 1);
    await until(() => turnsOf(only(next.children)).length === 1);
    expect(only(next.children).sent[0]?.id).toBe(msg(2));
    expect(JSON.stringify(only(next.children).sent[0])).not.toContain('prompt 3');
  });

  test('work in the background still goes on after the answered message when the one behind it was taken back', async () => {
    const made = stored();
    const child = waiting(made);
    child.say({ t: 'workers', workers: [{ id: 'toolu_1' }] });
    say(child, msg(1), 'Workers started.');
    await until(() => made.posted.length === 1);
    await made.turns.report(note(msg(1)));
    made.turns.start(message(2, { author: BOB_ID, from: BOB }));
    const asked = withdraw(made, 2, BOB_ID);
    await until(() => drops(child).length === 1);
    dropped(child, 2, true);
    expect(await asked).toBe(true);
    const next = fresh({ unfinished: made.file, goOnMs: 10 });
    next.turns.restore();
    await until(() => next.children.length === 1);
    await until(() => turnsOf(only(next.children)).length === 1);
    expect(next.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
    say(only(next.children), String(turnsOf(only(next.children))[0]));
    await until(() => next.followed.length === 1);
    expect(next.followed[0]?.after).toBe(msg(1));
  });

  test('and still goes on after one more restart when the message taken back came before that work went on', async () => {
    const made = stored();
    const child = waiting(made);
    child.say({ t: 'workers', workers: [{ id: 'toolu_1' }] });
    say(child, msg(1), 'Workers started.');
    await until(() => made.posted.length === 1);
    const next = fresh({ unfinished: made.file, goOnMs: 10_000 });
    next.turns.restore();
    next.turns.start(message(2));
    await until(() => next.children.length === 1);
    const again = only(next.children);
    await until(() => turnsOf(again).length === 2);
    expect(await taken(next, again, 2)).toBe(true);
    const last = fresh({ unfinished: made.file, goOnMs: 10 });
    last.turns.restore();
    await until(() => last.children.length === 1);
    await until(() => turnsOf(only(last.children)).length === 1);
    say(only(last.children), String(turnsOf(only(last.children))[0]));
    await until(() => last.followed.length === 1);
    expect(last.followed[0]?.after).toBe(msg(1));
  });

  test('a message the box is about to answer again is held, so it stays instead of being unknown', async () => {
    const made = stored();
    waiting(made, 2);
    const next = fresh({ unfinished: made.file, goOnMs: 40 });
    next.turns.restore();
    expect(await withdraw(next, 2)).toBe(false);
    await until(() => next.children.length === 1);
    await until(() => turnsOf(only(next.children)).length === 1);
    expect(await Promise.all([withdraw(next, 1), withdraw(next, 2)])).toEqual([false, false]);
    say(only(next.children), msg(2));
    await until(() => next.posted.length === 1);
    expect(next.posted[0]?.answers).toEqual([msg(1), msg(2)]);
  });
});
