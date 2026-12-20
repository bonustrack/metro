import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import type { ChatModel } from '@metro-labs/core/chat';
import type { RuntimeSetup } from '@metro-labs/core/runner-link';
import type { Connection, ModelSetup } from '@metro-labs/inference/model-config';
import type { TurnInput } from '../src/chat/queue.ts';
import { runtimeSetupFor } from '../src/chat/runner-setup.ts';
import { ALICE, ALICE_ID, FakeChild, only, rig as makeRig, tick, until, type Rig } from './chat-rig.ts';

const CHAT = 'chatCodex01';
const CLAUDE_SESSION = 'c2a0d3e4-2222-4333-8444-555566667777';
const CODEX_SESSION = 'codex:019b2c3e-1111-7222-8333-944455556666';
const CODEX_PICK: ChatModel = { connection: 'connCodex01', model: 'gpt-x' };
const CLAUDE_PICK: ChatModel = { connection: 'connClaude1', model: 'claude-opus-5-5' };
const HISTORY = [{ role: 'person', name: 'Alice', text: 'Earlier', tools: [] }];

const connection = (id: string, provider: Connection['provider'], model: string): Connection =>
  ({ id, provider, label: id, model, apiKey: '', region: '', zdr: false, revision: 1, codex: null, gemini: null, claudeToken: '', account: { email: null, plan: null, method: null }, signedOut: false });

const SETUP: ModelSetup = {
  primary: { connection: 'connCodex01', model: 'gpt-x' },
  fallbacks: [],
  connections: [connection('connCodex01', 'codex', 'gpt-x'), connection('connClaude1', 'anthropic', 'claude-opus-5-5')],
  source: 'organization',
};

const rigs: Rig[] = [];

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

interface CodexRig {
  made: Rig;
  remote: FakeChild[];
  spawned: RuntimeSetup[];
  asked: { chat: string; before: string }[];
}

function codexRig(history: () => Promise<unknown[]> = () => Promise.resolve(HISTORY), over: Parameters<typeof makeRig>[0] = {}): CodexRig {
  const remote: FakeChild[] = [];
  const spawned: RuntimeSetup[] = [];
  const asked: { chat: string; before: string }[] = [];
  const made = makeRig({
    runner: {
      spawn: (codex) => {
        spawned.push(codex);
        const child = new FakeChild();
        remote.push(child);
        return child;
      },
      takes: (given) => runtimeSetupFor(given, SETUP),
    },
    history: (chat, before) => {
      asked.push({ chat, before });
      return history();
    },
    ...over,
  });
  rigs.push(made);
  return { made, remote, spawned, asked };
}

const input = (n: number, model: ChatModel | null = null): TurnInput => ({ id: `msg0000000${String(n)}`, chat: CHAT, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE, model });

async function answer(child: FakeChild, id: string, session: string | null = null): Promise<void> {
  child.say({ t: 'took', r: id });
  if (session !== null) child.say({ t: 'session', id: session });
  child.say({ t: 'part', r: id, n: 0, part: { type: 'text', text: 'Done.' } });
  child.say({ t: 'done', r: id, state: 'done', error: null });
  child.say({ t: 'idle' });
  await tick(20);
}

const ended = (child: FakeChild): boolean => child.sent.some((line) => line.t === 'end');

describe('which chats run in Codex', () => {
  test("a chat goes to Codex when its pick is on a Codex connection, else when the route's first model is, with the route's effort", () => {
    expect(runtimeSetupFor({ model: CODEX_PICK }, SETUP)).toEqual({ name: 'codex', pick: CODEX_PICK, effort: 'low' });
    expect(runtimeSetupFor({ model: null }, SETUP)).toEqual({ name: 'codex', pick: CODEX_PICK, effort: 'low' });
    expect(runtimeSetupFor({ model: CLAUDE_PICK }, SETUP)).toBeNull();
    expect(runtimeSetupFor({ model: { connection: 'connGone001', model: 'gpt-x' } }, SETUP)).toBeNull();
    const claudeRoute: ModelSetup = { ...SETUP, primary: { connection: 'connClaude1', model: '' }, effort: { main: 'high' } };
    expect(runtimeSetupFor({ model: undefined }, claudeRoute)).toBeNull();
    expect(runtimeSetupFor({ model: CODEX_PICK }, claudeRoute)).toEqual({ name: 'codex', pick: CODEX_PICK, effort: 'high' });
    expect(runtimeSetupFor({ model: CODEX_PICK }, { ...SETUP, effort: { main: 'asked' } })).toEqual({ name: 'codex', pick: CODEX_PICK });
  });

  test('a new Codex chat starts in the runner with its setup, and no earlier messages are read', async () => {
    const { made, remote, spawned, asked } = codexRig();
    made.turns.start(input(1, CODEX_PICK));
    await until(() => remote.length === 1 && only(remote).sent.length === 1);
    expect(spawned).toEqual([{ name: 'codex', pick: CODEX_PICK, effort: 'low' }]);
    expect(only(remote).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000001', chat: CHAT, resume: null, model: CODEX_PICK });
    expect(only(remote).sent[0]?.history).toBeUndefined();
    expect(made.children).toHaveLength(0);
    expect(asked).toHaveLength(0);
  });

  test('a Codex chat resumes its own thread with the earlier messages beside it, and a Claude Code session is never resumed in it', async () => {
    const { made, remote, asked } = codexRig();
    made.sessions.kept.set(CHAT, CODEX_SESSION);
    made.turns.start(input(1));
    await until(() => remote.length === 1 && only(remote).sent.length === 1);
    expect(only(remote).sent[0]).toMatchObject({ resume: CODEX_SESSION, history: HISTORY });
    expect(asked).toEqual([{ chat: CHAT, before: 'msg00000001' }]);
    await answer(only(remote), 'msg00000001');
    only(remote).exit(0);
    await until(() => made.turns.liveCount() === 0);
    made.sessions.kept.set(CHAT, CLAUDE_SESSION);
    made.turns.start(input(2));
    await until(() => remote.length === 2 && only(remote, 1).sent.length === 1);
    expect(only(remote, 1).sent[0]).toMatchObject({ resume: null, history: HISTORY });
  });

  test('a Claude Code chat after Codex starts afresh on the box from the visible messages, and a failed read starts it without them', async () => {
    let fail = false;
    const { made, asked } = codexRig(() => (fail ? Promise.reject(new Error('api down')) : Promise.resolve(HISTORY)));
    made.sessions.kept.set(CHAT, CODEX_SESSION);
    made.turns.start(input(1, CLAUDE_PICK));
    await until(() => made.children.length === 1 && only(made.children).sent.length === 1);
    expect(only(made.children).sent[0]).toMatchObject({ resume: null, history: HISTORY, model: CLAUDE_PICK });
    expect(asked).toHaveLength(1);
    await answer(only(made.children), 'msg00000001');
    only(made.children).exit(0);
    await until(() => made.turns.liveCount() === 0);
    fail = true;
    made.turns.start(input(2, CLAUDE_PICK));
    await until(() => made.children.length === 2 && only(made.children, 1).sent.length === 1);
    expect(only(made.children, 1).sent[0]).toMatchObject({ resume: null, model: CLAUDE_PICK });
    expect(only(made.children, 1).sent[0]?.history).toBeUndefined();
  });

  test('a busy session never takes a message of the other runtime: it waits, the session ends once quiet, and the other one answers it', async () => {
    const { made, remote } = codexRig(undefined, { keepMs: 60_000 });
    made.turns.start(input(1, CLAUDE_PICK));
    await until(() => made.children.length === 1);
    const box = only(made.children);
    expect(made.turns.start(input(2, CODEX_PICK))).toEqual({ queued: true });
    await tick(10);
    expect(box.sent.map((line) => line.id)).toEqual(['msg00000001']);
    expect(remote).toHaveLength(0);
    await answer(box, 'msg00000001', CLAUDE_SESSION);
    expect(ended(box)).toBe(true);
    box.exit(0);
    await until(() => remote.length === 1 && only(remote).sent.length === 1);
    expect(only(remote).sent[0]).toMatchObject({ id: 'msg00000002', resume: null, model: CODEX_PICK });
  });

  test('a kept Codex session ends when the next message picks a Claude model, and two Codex models share one session', async () => {
    const { made, remote } = codexRig(undefined, { runnerKeepMs: 60_000 });
    made.turns.start(input(1, CODEX_PICK));
    await until(() => remote.length === 1);
    const codex = only(remote);
    made.turns.start(input(2, { connection: 'connCodex01', model: 'gpt-y' }));
    await tick(10);
    expect(codex.sent.map((line) => line.id)).toEqual(['msg00000001', 'msg00000002']);
    await answer(codex, 'msg00000001', CODEX_SESSION);
    await answer(codex, 'msg00000002');
    expect(ended(codex)).toBe(false);
    made.turns.start(input(3, CLAUDE_PICK));
    expect(ended(codex)).toBe(true);
    codex.exit(0);
    await until(() => made.children.length === 1 && only(made.children).sent.length === 1);
    expect(only(made.children).sent[0]).toMatchObject({ id: 'msg00000003', resume: null });
  });
});
