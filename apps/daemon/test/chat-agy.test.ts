import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import type { ChatFile } from '@metro-labs/core/chat';
import type { RuntimeSetup } from '@metro-labs/core/runner-link';
import type { StoreInput } from '../src/chat/files.ts';
import type { TurnInput } from '../src/chat/queue.ts';
import { runtimeSetupFor } from '../src/chat/runner-setup.ts';
import { callAskers, setStreamAskers } from '../src/mcp-server/chat-askers.ts';
import { makeConnection, setupOf } from '../../../packages/inference/test/model-fixture.ts';
import { ALICE, ALICE_ID, FakeChild, only, rig as makeRig, tick, until, type Rig } from './chat-rig.ts';

const CLAUDE_SESSION = 'c2a0d3e4-2222-4333-8444-555566667777';
const GEMINI = makeConnection('gemini', { id: 'cn-gemini', model: 'gemini-4-neon-low' });
const ANTHROPIC = makeConnection('anthropic', { id: 'cn-anthropic', model: 'claude-opus-5-5' });
const AGY: RuntimeSetup = { name: 'agy', pick: { connection: 'cn-gemini', model: 'gemini-4-neon-low' } };
const AGY_HIGH: RuntimeSetup = { name: 'agy', pick: { connection: 'cn-gemini', model: 'gemini-4-neon-high' } };
const AGY_OTHER: RuntimeSetup = { name: 'agy', pick: { connection: 'cn-gemini-2', model: 'gemini-4-neon-high' } };

const rigs: Rig[] = [];
afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

const input = (n: number, chat = 'chat0000001', model: TurnInput['model'] = null): TurnInput => ({ id: `msg0000000${String(n)}`, chat, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE, model });

interface AgyRig {
  made: Rig;
  remote: FakeChild[];
  setups: RuntimeSetup[];
  history: [string, string][];
  stored: StoreInput[];
}

function agyRig(takes: (given: TurnInput) => RuntimeSetup | null, items: unknown[] = []): AgyRig {
  const remote: FakeChild[] = [];
  const setups: RuntimeSetup[] = [];
  const history: [string, string][] = [];
  const stored: StoreInput[] = [];
  const made = makeRig({
    runner: {
      spawn: (runtime) => {
        setups.push(runtime);
        const child = new FakeChild();
        remote.push(child);
        return child;
      },
      takes,
    },
    history: (ask) => {
      history.push([ask.chat, ask.before]);
      return Promise.resolve({ history: items });
    },
    store: (given): Promise<ChatFile> => {
      stored.push(given);
      return Promise.resolve({ id: 'file0000001', name: given.name, type: given.type, size: given.bytes.length });
    },
  });
  rigs.push(made);
  return { made, remote, setups, history, stored };
}

async function answer(child: FakeChild, id: string, session: string): Promise<void> {
  child.say({ t: 'took', r: id });
  child.say({ t: 'session', id: session });
  child.say({ t: 'part', r: id, n: 0, part: { type: 'text', text: 'Done.' } });
  child.say({ t: 'done', r: id, state: 'done', error: null });
  child.say({ t: 'idle' });
  await tick(20);
}

describe('which chats go to agy in the runner', () => {
  test('a poll belongs to its author and survives subsequent runner output', async () => {
    const { made, remote } = agyRig(() => AGY);
    const message = input(1);
    made.turns.start(message);
    await until(() => remote.length === 1 && only(remote).sent.length > 0);
    const stream = String(only(remote).sent[0]?.stream);
    const questions = [{ question: 'Drink?', header: '', multiSelect: false, options: ['Tea', 'Coffee'].map(label => ({ label, description: '' })) }];
    const waiting = made.turns.poll(stream, questions);
    const part = (await made.turns.watch(message.id, -1, 0)).parts?.[0];
    if (part?.type !== 'approval') throw new Error('Missing poll');
    expect(part.state).toBe('waiting');
    const decision = { allow: true, answers: { 'Drink?': 'Tea' } };
    expect(() => made.turns.answer(message.id, part.id, decision, 'user_01BOB')).toThrow();
    expect(made.turns.answer(message.id, part.id, decision, ALICE_ID)).toBe(true);
    expect(await waiting).toEqual(decision.answers);
    await answer(only(remote), message.id, 'agy:sess-new-0001');
    expect((await made.turns.watch(message.id, -1, 0)).parts).toMatchObject([{ state: 'allowed', answers: decision.answers }, { text: 'Done.' }]);
  });
  test("a chat on a Gemini model goes to agy with its model and the route's effort, and needs no Google sign-in", () => {
    const setup = { ...setupOf('cn-gemini', [GEMINI, ANTHROPIC]), effort: { main: 'medium' as const } };
    expect(runtimeSetupFor(input(1), setup)).toEqual({ name: 'agy', pick: { connection: 'cn-gemini', model: 'gemini-4-neon-low' }, effort: 'medium' });
    expect(runtimeSetupFor(input(2, 'chat0000001', { connection: 'cn-gemini', model: 'gemini-4-neon-high' }), setup)).toMatchObject({ name: 'agy', pick: { connection: 'cn-gemini', model: 'gemini-4-neon-high' } });
    expect(runtimeSetupFor(input(3, 'chat0000001', { connection: 'cn-anthropic', model: 'claude-opus-5-5' }), setup)).toBeNull();
  });

  test('a chat on another model, or on a Gemini account the organization no longer has, stays on the box', () => {
    const setup = setupOf('cn-anthropic', [GEMINI, ANTHROPIC]);
    expect(runtimeSetupFor(input(1), setup)).toBeNull();
    expect(runtimeSetupFor(input(2, 'chat0000001', { connection: 'cn-unknown', model: 'gemini-4-neon-low' }), setup)).toBeNull();
    expect(runtimeSetupFor(input(3, 'chat0000001', { connection: 'cn-gemini', model: 'gemini-4-neon-low' }), setup)).toMatchObject({ name: 'agy' });
  });
});

describe('agy chats in ChatTurns', () => {
  test('an agy chat starts in the runner with its setup, and a Claude Code session is never resumed there: the chat history goes instead', async () => {
    const items = [{ role: 'person', name: 'Alice', text: 'Earlier', tools: [] }];
    const { made, remote, setups, history } = agyRig(() => AGY, items);
    made.sessions.kept.set('chat0000001', CLAUDE_SESSION);
    made.turns.start(input(1));
    await until(() => only(remote).sent.length > 0);
    expect(setups).toEqual([AGY]);
    expect(history).toEqual([['chat0000001', 'msg00000001']]);
    expect(only(remote).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000001', resume: null, history: items });
    await answer(only(remote), 'msg00000001', 'agy:sess-new-0001');
    expect(made.sessions.kept.get('chat0000001')).toBe('agy:sess-new-0001');
  });

  test('an agy session is resumed in agy with the history beside it, and resumed nowhere else', async () => {
    let place: RuntimeSetup | null = AGY;
    const { made, remote } = agyRig(() => place, [{ role: 'person', name: 'Alice', text: 'Earlier', tools: [] }]);
    made.sessions.kept.set('chat0000001', 'agy:sess-old-0001');
    made.turns.start(input(1));
    await until(() => only(remote).sent.length > 0);
    expect(only(remote).sent[0]).toMatchObject({ resume: 'agy:sess-old-0001' });
    await answer(only(remote), 'msg00000001', 'agy:sess-old-0001');
    only(remote).exit(0);
    await until(() => made.turns.liveCount() === 0);
    place = null;
    made.turns.start(input(2));
    await until(() => made.children.length === 1 && only(made.children).sent.length > 0);
    expect(only(made.children).sent[0]).toMatchObject({ resume: null, history: [{ text: 'Earlier' }] });
  });

  test('a busy Claude Code session ends after its reply when the next message is for agy, which then starts in the runner', async () => {
    let place: RuntimeSetup | null = null;
    const { made, remote } = agyRig(() => place);
    made.turns.start(input(1));
    place = AGY;
    expect(made.turns.start(input(2))).toEqual({ queued: true });
    expect(only(made.children).sent.filter((line) => line.t === 'turn')).toHaveLength(1);
    await answer(only(made.children), 'msg00000001', CLAUDE_SESSION);
    await until(() => only(made.children).sent.some((line) => line.t === 'end'));
    only(made.children).exit(0);
    await until(() => remote.length === 1 && only(remote).sent.length > 0);
    expect(only(remote).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002', resume: null });
  });

  test('a Gemini chat moved to another model or Google account ends its agy process, and a new one loads the same conversation', async () => {
    let place: RuntimeSetup = AGY;
    const { made, remote, setups } = agyRig(() => place);
    made.turns.start(input(1));
    await until(() => remote.length === 1 && only(remote).sent.length > 0);
    await answer(only(remote), 'msg00000001', 'agy:sess-new-0001');
    for (const [n, next] of [[2, AGY_HIGH], [3, AGY_OTHER]] as const) {
      place = next;
      made.turns.start(input(n));
      await until(() => remote[n - 2]?.sent.some((line) => line.t === 'end') === true);
      remote[n - 2]?.exit(0);
      await until(() => remote.length === n && (remote[n - 1]?.sent.length ?? 0) > 0);
      expect(remote[n - 1]?.sent[0]).toMatchObject({ t: 'turn', id: `msg0000000${String(n)}`, resume: 'agy:sess-new-0001' });
      await answer(remote[n - 1] ?? new FakeChild(), `msg0000000${String(n)}`, 'agy:sess-new-0001');
    }
    expect(setups).toEqual([AGY, AGY_HIGH, AGY_OTHER]);
  });

  test('two messages on the same Gemini model share one agy process', async () => {
    const { made, remote } = agyRig(() => AGY);
    made.turns.start(input(1));
    await until(() => remote.length === 1 && only(remote).sent.length > 0);
    await answer(only(remote), 'msg00000001', 'agy:sess-new-0001');
    made.turns.start(input(2));
    await tick(10);
    expect(remote).toHaveLength(1);
    expect(only(remote).sent.filter((line) => line.t === 'turn').map((line) => line.id)).toEqual(['msg00000001', 'msg00000002']);
    expect(only(remote).sent.some((line) => line.t === 'end')).toBe(false);
  });

  test('a file the runner sends in chunks is stored in the chat and shown where agy reserved its place', async () => {
    const { made, remote, stored } = agyRig(() => AGY);
    made.turns.start(input(1));
    const child = only(remote);
    const bytes = Buffer.alloc(900 * 1024, 3);
    child.say({ t: 'took', r: 'msg00000001' });
    child.say({ t: 'part', r: 'msg00000001', n: 0, part: { type: 'text', text: 'Here it is.' } });
    child.say({ t: 'file', r: 'msg00000001', n: 1, at: 0, data: bytes.subarray(0, 512 * 1024).toString('base64') });
    child.say({ t: 'file', r: 'msg00000001', n: 1, at: 512 * 1024, data: bytes.subarray(512 * 1024).toString('base64') });
    child.say({ t: 'share', r: 'msg00000001', n: 1, name: 'Cat_1.png', type: 'image/png', size: bytes.length });
    child.say({ t: 'usage', r: 'msg00000001', model: 'gemini-4-neon-low', input: 10, output: 5, cached: 2, thought: 1, total: 18 });
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null, tokens: 18 });
    await until(() => made.posted.length === 1);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ chat: 'chat0000001', message: 'msg00000001', name: 'Cat_1.png', type: 'image/png' });
    expect(stored[0]?.bytes.equals(bytes)).toBe(true);
    expect(made.posted[0]?.reply.parts).toEqual([{ type: 'text', text: 'Here it is.' }, { type: 'file', file: { id: 'file0000001', name: 'Cat_1.png', type: 'image/png', size: bytes.length } }]);
  });

  test('a file with a gap or a wrong size is left out of the reply', async () => {
    const { made, remote, stored } = agyRig(() => AGY);
    made.turns.start(input(1));
    const child = only(remote);
    child.say({ t: 'file', r: 'msg00000001', n: 0, at: 0, data: Buffer.from('abcd').toString('base64') });
    child.say({ t: 'file', r: 'msg00000001', n: 0, at: 9, data: Buffer.from('efgh').toString('base64') });
    child.say({ t: 'share', r: 'msg00000001', n: 0, name: 'a.png', type: 'image/png', size: 8 });
    child.say({ t: 'file', r: 'msg00000001', n: 1, at: 0, data: Buffer.from('abcd').toString('base64') });
    child.say({ t: 'share', r: 'msg00000001', n: 1, name: 'b.png', type: 'image/png', size: 5 });
    child.say({ t: 'part', r: 'msg00000001', n: 2, part: { type: 'text', text: 'Two images.' } });
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null });
    await until(() => made.posted.length === 1);
    expect(stored).toHaveLength(0);
    expect(made.posted[0]?.reply.parts.filter((part) => part.type === 'file')).toEqual([]);
  });
});

describe('who an Ask inside an agy chat works for', () => {
  test("a call agy makes without a tool call id works for the person of the agy turn running on its stream, and for nobody else's process", async () => {
    const { made, remote } = agyRig((given) => (given.chat === 'chat0000001' ? AGY : null));
    made.turns.start(input(1));
    await until(() => remote.length === 1 && only(remote).sent.length > 0);
    const stream = String(only(remote).sent[0]?.stream);
    expect(made.turns.askersOfStream(stream)).toEqual([ALICE_ID]);
    setStreamAskers(made.turns.askersOfStream);
    expect(await callAskers({}, stream, 20)).toEqual([ALICE_ID]);
    expect(await callAskers({}, 'strmUnknown', 20)).toEqual([]);
    expect(await callAskers({}, undefined, 20)).toEqual([]);
    made.turns.start({ ...input(2, 'chat0000002'), author: 'user_01BOB' });
    await until(() => made.children.length === 1 && only(made.children).sent.length > 0);
    expect(made.turns.askersOfStream(String(only(made.children).sent[0]?.stream))).toEqual([]);
    await answer(only(remote), 'msg00000001', 'agy:sess-new-0001');
    expect(made.turns.askersOfStream(stream)).toEqual([]);
    setStreamAskers(() => []);
  });
});
