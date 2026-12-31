import { describe, expect, test } from 'bun:test';
import type { ChatFile, ChatPart, ReplyState } from '@metro-labs/core/chat';
import { HttpError, NotFoundError } from '@metro-labs/client/api/client';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { handQueued, inOrder } from '../src/lib/chat-handover.ts';
import { composerAction, dayBreaks, firstAnchor, joinedNext, liveAnchor, modelSwitches, pendingRun, queueAllowed, replyWaits, retryList, threadOrder } from '../src/lib/chat-order.ts';
import { outboxView, outgoingMessage, outgoingOf, sendOutgoing } from '../src/lib/chat-outbox.ts';
import { hasSend, leftForWatch, rememberSend, takeSend } from '../src/lib/chat-sends.ts';
import { dockState, noteKind, replyEnded, TurnWatch, type LiveTurn, type TurnApi } from '../src/lib/chat-turn.ts';
import { holdFiles, uploadStateOf, uploadsOf } from '../src/lib/chat-uploads.ts';
import { turnApi, turnView as view } from './chat-fixtures.ts';

const asked = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, seq: 0, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: 1, text: id, files: [], model: null, reply: null, ...extra });
const reply = (id: string, replyTo: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, seq: 0, role: 'assistant', author: null, replyTo, answeredBy: null, at: 1, text: null, files: [], reply: { parts: [], state: 'done', error: null }, ...extra });
const seq = (messages: ChatMessage[]): ChatMessage[] => messages.map((m, i) => ({ ...m, seq: i + 1 }));
const ids = (messages: readonly ChatMessage[]): string[] => messages.map((m) => m.id);
const live = (extra: Partial<LiveTurn>): LiveTurn => ({ phase: 'live', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: [], ...extra });

function rows(messages: ChatMessage[], answers: string[], guess: string | null): string[] {
  const anchor = liveAnchor(messages, answers, guess);
  return messages.flatMap((m) => (m.id === anchor ? [m.id, 'live'] : [m.id]));
}

describe('which boxes take a message while the agent answers', () => {
  const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.349', owner: null, ...extra });

  test('a live box on beta.349 or later; an unknown version never hides it; nothing before the status is known', () => {
    expect(queueAllowed(status({}))).toBe(true);
    expect(queueAllowed(status({ version: '0.1.0-beta.360' }))).toBe(true);
    expect(queueAllowed(status({ version: null }))).toBe(true);
    expect(queueAllowed(status({ version: '0.1.0-beta.348' }))).toBe(false);
    expect(queueAllowed(status({ state: 'offline' }))).toBe(false);
    expect(queueAllowed(undefined)).toBe(false);
  });
});

describe('a reply whose message joined the next one', () => {
  test('has no row when it shows nothing, and keeps its row with steps, words, an error or a stop', () => {
    const of = (parts: ChatPart[], state: ReplyState = 'done'): ChatMessage => reply('r', 'a', { reply: { parts, state, error: null } });
    expect(joinedNext(of([]))).toBe(true);
    expect(joinedNext(of([{ type: 'text', text: ' ' }]))).toBe(true);
    expect(joinedNext(of([{ type: 'text', text: 'Hi' }]))).toBe(false);
    expect(joinedNext(of([{ type: 'tool', id: 't', name: 'Bash', input: '', result: '', ok: true }]))).toBe(false);
    expect(joinedNext(of([], 'error'))).toBe(false);
    expect(joinedNext(of([], 'stopped'))).toBe(false);
    expect(joinedNext(asked('a'))).toBe(false);
  });
});

describe('a model switch in the feed', () => {
  test('names the model before and the model after, above the first message sent with another model, and a message with no model changes nothing', () => {
    const gpt = { id: 'gpt-6', name: 'GPT' };
    const claude = { id: 'claude-5', name: 'Claude' };
    const feed = [asked('a', { model: gpt }), reply('r1', 'a'), asked('b', { model: { id: 'gpt-6', name: 'gpt-6' } }), asked('c'), asked('d', { model: claude }), asked('e', { model: claude }), asked('f', { model: gpt })];
    expect([...modelSwitches(feed)]).toEqual([['d', { from: { id: 'gpt-6', name: 'gpt-6' }, to: claude }], ['f', { from: claude, to: gpt }]]);
    expect(modelSwitches([asked('a'), asked('b', { model: gpt })]).size).toBe(0);
  });
});

describe('the composer while the agent answers', () => {
  test('a newer box shows Send when there is something to send and Stop when the field is empty', () => {
    expect(composerAction(true, true, true)).toBe('send');
    expect(composerAction(true, false, true)).toBe('stop');
    expect(composerAction(false, true, true)).toBe('send');
    expect(composerAction(false, false, true)).toBe('send');
  });

  test('an older box keeps Stop while the agent answers, whatever is typed, and holds Send until the reply is saved', () => {
    expect(composerAction(true, true, false)).toBe('stop');
    expect(composerAction(true, false, false)).toBe('stop');
    expect(dockState(live({}), true, false)).toEqual({ waiting: true, stoppable: true });
    expect(dockState(live({ phase: 'done', delivery: 'pending' }), true, false)).toEqual({ waiting: true, stoppable: false });
    expect(dockState(live({ phase: 'done', delivery: 'saved' }), true, false)).toEqual({ waiting: false, stoppable: false });
  });

  test('a newer box never holds Send, and Stop covers a message that waits on the box', () => {
    expect(dockState(live({}), true, true)).toEqual({ waiting: false, stoppable: true });
    expect(dockState(live({ phase: 'idle' }), true, true)).toEqual({ waiting: false, stoppable: false });
    expect(dockState(live({ phase: 'waiting' }), true, true)).toEqual({ waiting: false, stoppable: true });
    expect(dockState(live({ phase: 'done', delivery: 'pending' }), true, true)).toEqual({ waiting: false, stoppable: false });
    expect(dockState(live({}), false, true)).toEqual({ waiting: false, stoppable: false });
  });
});

describe('the order of a chat with messages that waited', () => {
  const answered = seq([
    asked('m1', { answeredBy: 'r1' }),
    asked('m2', { answeredBy: 'r23' }),
    asked('m3', { answeredBy: 'r23' }),
    reply('r1', 'm1'),
    asked('m4'),
    reply('r23', 'm3'),
  ]);

  test('every reply sits under the last message it answers, and the messages that waited keep their order above it', () => {
    expect(ids(threadOrder(answered))).toEqual(['m1', 'r1', 'm2', 'm3', 'r23', 'm4']);
    expect(ids(pendingRun(answered))).toEqual(['m4']);
  });

  test('a message said to another person waits for no reply', () => {
    const said = seq([asked('m1'), reply('r1', 'm1'), asked('a1', { aside: true }), asked('m2'), asked('a2', { aside: true })]);
    expect(ids(threadOrder(said))).toEqual(['m1', 'r1', 'a1', 'm2', 'a2']);
    expect(ids(pendingRun(said))).toEqual(['m2']);
  });

  test('replies saved before answeredBy existed still sit under the message they name', () => {
    const old = seq([asked('m1'), reply('r1', 'm1'), asked('m2'), reply('r2', 'm2')]);
    expect(ids(threadOrder(old))).toEqual(['m1', 'r1', 'm2', 'r2']);
    expect(pendingRun(old)).toEqual([]);
  });

  test('a stopped reply that also answers the messages its stop dropped sits under the last of them', () => {
    const stopped = seq([asked('m1', { answeredBy: 'rs' }), asked('m2', { answeredBy: 'rs' }), asked('m3', { answeredBy: 'rs' }), reply('rs', 'm1')]);
    expect(ids(threadOrder(stopped))).toEqual(['m1', 'm2', 'm3', 'rs']);
    expect(pendingRun(stopped)).toEqual([]);
  });

  test('a reply whose message is no longer on the page stays where it was', () => {
    expect(ids(threadOrder(seq([reply('r0', 'gone'), asked('m1'), reply('r1', 'm1')])))).toEqual(['r0', 'm1', 'r1']);
  });

  test('the live reply shows under the messages its turn answers, so a message sent meanwhile shows below it', () => {
    const running = seq([asked('m1', { answeredBy: 'r1' }), asked('m2'), asked('m3'), reply('r1', 'm1'), asked('m4')]);
    const ordered = threadOrder(running);
    expect(ids(pendingRun(running))).toEqual(['m2', 'm3', 'm4']);
    expect(rows(ordered, ['m2', 'm3'], 'm4')).toEqual(['m1', 'r1', 'm2', 'm3', 'live', 'm4']);
    expect(rows(ordered, [], 'm4')).toEqual(['m1', 'r1', 'm2', 'm3', 'm4', 'live']);
    expect(rows(ordered, ['elsewhere'], null)).toEqual(['m1', 'r1', 'm2', 'm3', 'm4']);
  });

  test('before the box says what a turn answers, the reply waits under the page\'s own message, else under the last unanswered one', () => {
    const run = [asked('m2'), asked('m3')];
    expect(firstAnchor(run, run[0] ?? null, true)).toBe('m2');
    expect(firstAnchor(run, run[0] ?? null, false)).toBe('m3');
    expect(firstAnchor([], null, false)).toBeNull();
  });

  test('nothing moves when the live reply is saved and the page reads the chat again', () => {
    const before = seq([asked('m1'), asked('m2')]);
    const shownBefore = rows(threadOrder(before), ['m1'], 'm2');
    expect(shownBefore).toEqual(['m1', 'live', 'm2']);
    const after = seq([asked('m1', { answeredBy: 'r1' }), asked('m2'), reply('r1', 'm1')]);
    const shownAfter = ids(threadOrder(after));
    expect(shownAfter).toEqual(['m1', 'r1', 'm2']);
    expect(shownAfter.indexOf('r1')).toBe(shownBefore.indexOf('live'));
  });

  test('a message sent while the agent answers shows at once, below the live reply, and keeps its row once real', async () => {
    const thread = seq([asked('mQ1')]);
    const tmp = outgoingMessage('ann', 'and also', [], 5);
    let land: (message: ChatMessage) => void = () => undefined;
    const sent = sendOutgoing('chatQUEUE01', tmp, [], () => new Promise((resolve) => { land = resolve; }));
    const shown = outboxView(threadOrder(thread), outgoingOf('chatQUEUE01'));
    expect(ids(shown.messages)).toEqual(['mQ1', tmp.id]);
    expect(rows(shown.messages, ['mQ1'], null)).toEqual(['mQ1', 'live', tmp.id]);
    const real = asked('mQ2', { text: 'and also', at: 5 });
    land(real);
    await sent;
    const landed = outboxView(threadOrder(seq([asked('mQ1'), real])), outgoingOf('chatQUEUE01'));
    expect(rows(landed.messages, ['mQ1'], 'mQ2')).toEqual(['mQ1', 'live', 'mQ2']);
    expect(landed.keyOf('mQ2')).toBe(tmp.id);
  });

  test('a day line shows only when a later day starts, even when a reply moved above an older message', () => {
    const day = 24 * 60 * 60_000;
    const base = new Date(2026, 11, 1, 23, 0).getTime();
    const thread = [asked('m1', { at: base }), reply('r1', 'm1', { at: base + day }), asked('m2', { at: base + 60_000 }), asked('m3', { at: base + day + 60_000 })];
    expect([...dayBreaks(thread)]).toEqual(['r1']);
  });
});

describe('the time under a saved reply', () => {
  const ended = (ms?: number): Partial<ChatMessage> => ({ at: 60_000, reply: { parts: [], state: 'done', error: null, ...(ms === undefined ? {} : { ms }) } });

  test('counts from the first message the reply answers, so the wait before the agent started is in it', () => {
    expect([...replyWaits([asked('m1', { at: 4_000 }), reply('r1', 'm1', ended(6_000))])]).toEqual([['r1', 56_000]]);
    const waited = [asked('m1', { at: 10_000, answeredBy: 'r1' }), asked('m2', { at: 30_000, answeredBy: 'r1' }), reply('r1', 'm2', ended(6_000))];
    expect(replyWaits(waited).get('r1')).toBe(50_000);
  });

  test('is never under what the box measured, and a reply with no time or no message on the page gets none', () => {
    expect(replyWaits([asked('m1', { at: 59_000 }), reply('r1', 'm1', ended(6_000))]).get('r1')).toBe(6_000);
    expect(replyWaits([asked('m1'), reply('old', 'm1', ended()), reply('r2', 'gone', ended(6_000))]).size).toBe(0);
  });
});

describe('Try again with messages that waited', () => {
  test('an older message left unanswered before an answered one is not pending any more', () => {
    expect(pendingRun(seq([asked('m1'), asked('m2', { answeredBy: 'r2' }), reply('r2', 'm2')]))).toEqual([]);
    expect(ids(pendingRun(seq([asked('m1'), asked('m2')])))).toEqual(['m1', 'm2']);
  });

  test('Try again shows only on the last unanswered message; an earlier one the box lost only holds the placeholder', () => {
    expect(noteKind(live({ phase: 'missing' }), true, null)).toBe('tryAgain');
    expect(noteKind(live({ phase: 'missing' }), false, null)).toBe('placeholder');
    expect(noteKind(live({ phase: 'failed', again: 'send', error: 'down' }), true, null)).toBe('tryAgain');
    expect(noteKind(live({ phase: 'failed', again: 'send', error: 'down' }), false, null)).toBe('placeholder');
    expect(noteKind(live({ phase: 'done', delivery: 'failed' }), false, null)).toBe('placeholder');
    expect(noteKind(live({ phase: 'done', delivery: 'failed' }), true, null)).toBe('unsaved');
  });

  test('while something runs or waits there is no Try again', () => {
    expect(noteKind(live({}), true, null)).toBe('none');
    expect(noteKind(live({ phase: 'waiting' }), true, null)).toBe('waiting');
    expect(noteKind(live({ phase: 'idle' }), true, null)).toBe('placeholder');
    expect(noteKind(live({ phase: 'done', delivery: 'pending' }), true, null)).toBe('none');
    expect(noteKind(live({}), true, 'The reply was not stopped.')).toBe('stopError');
  });

  test('a watch that lost the box offers to watch again wherever it is, since nothing is sent again', () => {
    expect(noteKind(live({ phase: 'failed', again: 'watch' }), false, null)).toBe('tryAgain');
    expect(replyEnded(live({ phase: 'failed', again: 'watch' }))).toBe(false);
    expect(replyEnded(live({ phase: 'missing' }))).toBe(true);
  });

  test('on a newer box Try again sends every unanswered message again in order; on an older box only the last', () => {
    const run = [asked('m1'), asked('m2'), asked('m3')];
    const last = run[2];
    if (last === undefined) throw new Error('no message');
    expect(ids(retryList(run, last, true))).toEqual(['m1', 'm2', 'm3']);
    expect(ids(retryList(run, last, false))).toEqual(['m3']);
  });
});

interface Run {
  shown: LiveTurn[];
  calls: string[];
  watch: TurnWatch;
  done: Promise<void>;
}

function apiWith(api: Partial<TurnApi>, calls: string[]): TurnApi {
  return turnApi({
    send: (_host, ticket) => { calls.push(`send ${ticket}`); return Promise.resolve({ turn: 't', queued: false }); },
    stop: (_host, turn) => { calls.push(`stop ${turn}`); return Promise.resolve(); },
    upload: (_host, _message, file) => { calls.push(`put ${file}`); return Promise.resolve(); },
    ...api,
  });
}

function watchWith(api: Partial<TurnApi>, message: string, sentAt = Date.now()): Run {
  const shown: LiveTurn[] = [];
  const calls: string[] = [];
  const watch = new TurnWatch({
    api: apiWith(api, calls),
    host: 'box.ts.net',
    chat: `chat-${message}`,
    message,
    sentAt,
    ticket: () => 'view',
    onChange: (turn) => { shown.push(turn); },
    onDone: (delivery) => { calls.push(`done ${delivery}`); },
    onStopFailed: () => { calls.push('stop failed'); },
    onStopped: () => { calls.push('reread after stop'); },
    onDropped: () => { calls.push('reread after drop'); },
    signal: new AbortController().signal,
  });
  return { shown, calls, watch, done: watch.run() };
}

const answers = (shown: LiveTurn[]): string[] => shown.map((s) => `${s.phase}:${s.answers.join(',')}`);

describe('a message the box keeps waiting', () => {
  test('the queued start answer is accepted, the message waits, then follows the turn that answers it', async () => {
    rememberSend('msgWait0001', 'send-ticket', 'and this');
    const views = [
      view({ seq: 0, answers: [], queued: ['msgWait0001'] }),
      view({ seq: 2, parts: [{ type: 'text', text: 'Both' }], answers: ['msgWait0000', 'msgWait0001'], queued: [] }),
      view({ seq: 3, done: true, state: 'done', delivery: 'saved', answers: ['msgWait0000', 'msgWait0001'], queued: [] }),
    ];
    const run = watchWith({ send: () => Promise.resolve({ turn: 'msgWait0001', queued: true }), poll: () => Promise.resolve(views.shift() ?? view({ done: true, delivery: 'saved' })) }, 'msgWait0001');
    await run.done;
    expect(answers(run.shown)).toEqual(['starting:msgWait0001', 'waiting:', 'waiting:', 'live:msgWait0000,msgWait0001', 'done:msgWait0000,msgWait0001']);
    expect(run.shown.at(-2)?.parts).toEqual([{ type: 'text', text: 'Both' }]);
    expect(run.calls).toEqual(['done saved']);
  });

  test('Stop on a message that waits reaches the box, and the chat is read again once the box took it', async () => {
    rememberSend('msgWait0002', 'send-ticket', 'hi');
    let release: () => void = () => undefined;
    const run = watchWith({
      send: () => Promise.resolve({ turn: 'msgWait0002', queued: true }),
      poll: () => new Promise((resolve) => { release = () => { resolve(view({ done: true, state: 'stopped', delivery: 'saved', answers: ['msgWait0002'] })); }; }),
    }, 'msgWait0002');
    await until(() => run.shown.some((s) => s.phase === 'waiting'));
    run.watch.requestStop();
    await until(() => run.calls.includes('reread after stop'));
    release();
    await run.done;
    expect(run.calls).toEqual(['stop msgWait0002', 'reread after stop', 'done saved']);
  });

  test('a message the box knew and then dropped reads the chat again and is shown as not answered at once', async () => {
    const polls = [view({ seq: 0, answers: [], queued: ['msgDrop0001'] })];
    const run = watchWith({ poll: () => (polls.length > 0 ? Promise.resolve(polls.shift() ?? view({})) : Promise.reject(new NotFoundError('The agent has no reply in progress for this message.'))) }, 'msgDrop0001');
    await run.done;
    expect(run.shown.map((s) => s.phase)).toEqual(['waiting', 'missing']);
    expect(run.calls).toEqual(['reread after drop']);
  });

  test('a message the box never knew still gets its 30 s to arrive before it reads as not answered', async () => {
    let polls = 0;
    const run = watchWith({ poll: () => { polls += 1; return polls === 1 ? Promise.reject(new NotFoundError('not yet')) : Promise.resolve(view({ done: true, state: 'done', delivery: 'saved' })); } }, 'msgLate0002');
    await run.done;
    expect(run.shown.map((s) => s.phase)).toEqual(['done']);
    expect(run.calls).toEqual(['done saved']);
  });
});

async function until(ready: () => boolean): Promise<void> {
  for (let tick = 0; tick < 100 && !ready(); tick += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

describe('messages sent while the agent answers reach the box in order', () => {
  test('a later hand-over waits for the one before it in the same chat, not for other chats', async () => {
    const order: string[] = [];
    let first: () => void = () => undefined;
    const slow = inOrder('chatORDER01', () => new Promise<void>((resolve) => { first = () => { order.push('m1'); resolve(); }; }));
    const next = inOrder('chatORDER01', () => { order.push('m2'); return Promise.resolve(); });
    const other = inOrder('chatORDER02', () => { order.push('other chat'); return Promise.resolve(); });
    await other;
    await until(() => order.length > 0);
    expect(order).toEqual(['other chat']);
    first();
    await Promise.all([slow, next]);
    expect(order).toEqual(['other chat', 'm1', 'm2']);
  });

  test('a waiting message uploads its files before the box is asked to start it, since the box refuses files once it holds the message', async () => {
    const file: ChatFile = { id: 'fileQUEUE01', name: 'a.pdf', type: 'application/pdf', size: 1 };
    holdFiles('msgHand0001', [{ file, picked: { key: 'k', name: 'a.pdf', type: 'application/pdf', size: 1, preview: null, body: () => Promise.resolve(new Blob(['a'])) } }]);
    rememberSend('msgHand0001', 'send-ticket', 'look', [file]);
    const calls: string[] = [];
    await handQueued({ api: apiWith({ send: (_h, ticket) => { calls.push(`send ${ticket}`); return Promise.resolve({ turn: 'msgHand0001', queued: true }); } }, calls), host: 'box.ts.net', chat: 'chatHAND001', message: 'msgHand0001' });
    expect(calls).toEqual(['put fileQUEUE01', 'send send-ticket']);
    expect(uploadStateOf(uploadsOf('msgHand0001'), 'fileQUEUE01')).toBe('sent');
    expect(hasSend('msgHand0001')).toBe(false);
  });

  test('a hand-over that fails is left for the watch, which tries again when the message comes up', async () => {
    rememberSend('msgHand0002', 'send-ticket', 'hi');
    const calls: string[] = [];
    let failed = false;
    await handQueued({ api: apiWith({ send: () => Promise.reject(new HttpError('down', 500)) }, calls), host: 'box.ts.net', chat: 'chatHAND002', message: 'msgHand0002' }).catch(() => { failed = true; });
    expect(failed).toBe(true);
    expect(leftForWatch('msgHand0002')).toBe(true);
    expect(takeSend('msgHand0002')).toMatchObject({ ticket: 'send-ticket', text: 'hi' });
    expect(leftForWatch('msgHand0002')).toBe(false);
  });

  test('a message already handed over is not handed twice', async () => {
    const calls: string[] = [];
    await handQueued({ api: apiWith({}, calls), host: 'box.ts.net', chat: 'chatHAND003', message: 'msgNeverSent' });
    expect(calls).toEqual([]);
  });
});
