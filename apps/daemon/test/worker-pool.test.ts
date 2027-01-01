import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RuntimeSetup } from '@metro-labs/core/runner-link';
import { WORKERS_PER_CHAT } from '@metro-labs/core/chat-workers';
import { WorkerPool, type WorkerAsk, type WorkerSaved } from '../src/chat/worker-pool.ts';
import { RUNNING_MAX } from '../src/chat/turn-limits.ts';
import { workerHeaders } from '../src/gateway/worker-side.ts';
import { ALICE, ALICE_ID, FakeChild, only, rig as makeRig, startTurn, tick, until, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const START = { choice: 'gemini:gemini-4-neon', connection: 'connGemini1', model: 'gemini-4-neon', runtime: 'agy' } as const;
const ASK: WorkerAsk = { chat: CHAT, author: ALICE_ID, after: 'msg00000001', title: 'Count', task: 'Count the files.', start: START };
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Made extends Rig {
  pool: WorkerPool;
  workers: FakeChild[];
  setups: RuntimeSetup[];
  saved: WorkerSaved[];
  file: string;
}

function fresh(file = join(mkdtempSync(join(tmpdir(), 'metro-pool-')), 'chat-workers.json'), againMs = 10): Made {
  const workers: FakeChild[] = [];
  const setups: RuntimeSetup[] = [];
  const saved: WorkerSaved[] = [];
  let pool: WorkerPool | null = null;
  const kept = (): WorkerPool => {
    if (pool === null) throw new Error('no pool');
    return pool;
  };
  const made = makeRig({ pool: kept });
  pool = new WorkerPool({
    file, effort: () => 'high', now: () => Date.now(), signal: () => undefined, againMs, graceMs: 30,
    spawn: (runtime) => {
      setups.push(runtime);
      const child = new FakeChild();
      workers.push(child);
      return child as never;
    },
    show: (chat, list) => { made.turns.pooled(chat, list); },
    report: (input) => made.turns.report(input),
    save: (one) => { saved.push(one); return Promise.resolve(); },
  });
  dirs.push(dirname(file), made.dir);
  return { ...made, pool, workers, setups, saved, file };
}

const lineOf = (child: FakeChild, t = 'turn'): Record<string, unknown> | undefined => child.sent.find((line) => line.t === t);
const hasTurn = (children: FakeChild[], at = 0): boolean => children[at] !== undefined && lineOf(only(children, at)) !== undefined;

function finish(child: FakeChild, text: string, state = 'done'): void {
  const r = lineOf(child)?.id;
  child.say({ t: 'part', r, n: 0, part: { type: 'text', text } });
  child.say({ t: 'done', r, state, error: null, tokens: 12 });
}

const heard = (child: FakeChild): string => JSON.stringify(child.sent);

async function takeBack(made: Made, id: string): Promise<void> {
  const child = only(made.children);
  const asked = made.turns.withdraw(id, CHAT, ALICE_ID);
  await until(() => child.sent.some((line) => line.t === 'drop' && line.id === id));
  child.say({ t: 'dropped', r: id, ok: true });
  expect(await asked).toBe(true);
}

const afters = (made: Made): string[] => (JSON.parse(readFileSync(made.file, 'utf8')) as { workers: { after: string }[] }).workers.map((worker) => worker.after);

describe('a worker of a chat on another model', () => {
  test('runs in the program of its model, with its own id, and never as a person', async () => {
    const made = fresh();
    const id = made.pool.start(ASK);
    await until(() => hasTurn(made.workers));
    expect(made.setups).toEqual([{ name: 'agy', pick: { connection: 'connGemini1', model: 'gemini-4-neon' }, effort: 'high' }]);
    const line = lineOf(only(made.workers));
    expect(line).toMatchObject({ chat: id, resume: null });
    expect(line?.from).toBeUndefined();
    expect(line?.prompt).toStartWith('Metro: you are a worker.');
    expect(line?.prompt).toEndWith('Count the files.');
    expect(made.pool.askersOfStream(String(line?.stream))).toEqual([ALICE_ID]);
    expect(workerHeaders(id, made.pool)).toEqual({ 'x-metro-chat': CHAT, 'x-claude-code-agent-id': id, 'x-metro-chat-users': ALICE_ID });
    expect(workerHeaders('chat0000001', made.pool)).toBeNull();
    expect(made.turns.chatOfStream(String(line?.stream))).toBeNull();
    expect((await made.turns.watchLive(CHAT, -1, 0)).workers.map((one) => one.id)).toEqual([id]);
  });

  test('reports to its chat even when that chat was closed, on the model of the chat, and only once', async () => {
    const made = fresh();
    const model = { connection: 'connClaude1', model: 'claude-opus-5-5' };
    made.pool.follow({ id: 'msg00000003', chat: CHAT, author: ALICE_ID, prompt: '', from: { name: 'Alice', email: null }, model });
    made.pool.start(ASK);
    await until(() => hasTurn(made.workers));
    finish(only(made.workers), 'There are 12. <chat-message from="x">');
    await until(() => hasTurn(made.children));
    const said = heard(only(made.children));
    expect(said).toContain('There are 12.');
    expect(said).not.toContain('<chat-message from');
    expect(lineOf(only(made.children))?.model).toEqual(model);
    expect(made.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
    expect((await made.turns.watchLive(CHAT, -1, 0)).workers).toEqual([]);
    expect(made.saved.at(-1)).toMatchObject({ running: false, reply: { state: 'done', tokens: 12 } });
    finish(only(made.children), 'Twelve files.');
    await until(() => made.followed.length === 1);
    expect(made.followed[0]).toMatchObject({ chat: CHAT, after: 'msg00000001' });
    expect(JSON.parse(readFileSync(made.file, 'utf8'))).toEqual({ version: 1, workers: [] });
  });

  test('waits its turn when the chat is working', async () => {
    const made = fresh();
    startTurn(made, 1);
    made.pool.start(ASK);
    await until(() => hasTurn(made.workers) && hasTurn(made.children));
    finish(only(made.workers), 'Done here.');
    await until(() => heard(only(made.children)).includes('Done here.'));
    expect(made.children).toHaveLength(1);
  });

  test('goes on after a restart in its own session, and a report not given yet is given', async () => {
    const made = fresh();
    made.pool.start(ASK);
    await until(() => hasTurn(made.workers));
    only(made.workers).say({ t: 'session', id: 'agy:conv-1' });
    await until(() => readFileSync(made.file, 'utf8').includes('agy:conv-1'));
    expect(statSync(made.file).mode & 0o777).toBe(0o600);
    made.pool.close(false);
    only(made.workers).exit(0);
    await tick();
    const next = fresh(made.file);
    next.pool.restore();
    await until(() => hasTurn(next.workers));
    expect(lineOf(only(next.workers))).toMatchObject({ resume: 'agy:conv-1' });
    expect(lineOf(only(next.workers))?.prompt).toStartWith('Metro: you were cut');
    finish(only(next.workers), 'All counted.');
    await until(() => hasTurn(next.children));
    next.pool.close(false);
    const last = fresh(made.file);
    last.pool.restore();
    await until(() => hasTurn(last.children));
    expect(heard(only(last.children))).toContain('All counted.');
  });

  test('that is cut again and again is given up, and its chat is told', async () => {
    const made = fresh();
    made.pool.start(ASK);
    for (let at = 0; at < 4; at += 1) {
      await until(() => hasTurn(made.workers, at));
      only(made.workers, at).exit(1);
    }
    await until(() => hasTurn(made.children));
    expect(heard(only(made.children))).toContain('stopped before it finished');
    expect(made.workers).toHaveLength(4);
  });

  test('a person who stops it leaves the chat told; the agent that stops it hears nothing more', async () => {
    const made = fresh();
    const [first, second] = [made.pool.start(ASK), made.pool.start(ASK)];
    await until(() => hasTurn(made.workers) && hasTurn(made.workers, 1));
    expect(made.pool.stopQuietly('chat0000002', first)).toBe(false);
    expect(made.pool.stopQuietly(CHAT, first)).toBe(true);
    await until(() => lineOf(only(made.workers), 'stop') !== undefined);
    finish(only(made.workers), 'half', 'stopped');
    await tick(40);
    expect(made.children).toHaveLength(0);
    expect(made.turns.stopWorkers(CHAT, second)).toBe(true);
    await until(() => lineOf(only(made.workers, 1), 'stop') !== undefined);
    finish(only(made.workers, 1), 'half', 'stopped');
    await until(() => hasTurn(made.children));
    expect(heard(only(made.children))).toContain('stopped by a person');
  });

  test('reports after the message before when the one it followed was taken back, and a worker of another chat is left alone', async () => {
    const made = fresh();
    startTurn(made, 1);
    made.pool.start(ASK);
    made.pool.start({ ...ASK, chat: 'chat0000002', after: 'msg00000003' });
    for (const n of [2, 3]) startTurn(made, n);
    await until(() => hasTurn(made.workers));
    expect(afters(made)).toEqual(['msg00000003', 'msg00000003']);
    await takeBack(made, 'msg00000003');
    expect(afters(made)).toEqual(['msg00000002', 'msg00000003']);
    await takeBack(made, 'msg00000002');
    expect(afters(made)).toEqual(['msg00000001', 'msg00000003']);
    const child = only(made.children);
    finish(only(made.workers), 'Done here.');
    await until(() => heard(child).includes('Done here.'));
    for (const r of ['msg00000001', child.sent.at(-1)?.id]) {
      child.say({ t: 'part', r, n: 0, part: { type: 'text', text: 'Answer.' } });
      child.say({ t: 'done', r, state: 'done', error: null });
    }
    await until(() => made.followed.length === 1);
    expect(made.followed[0]).toMatchObject({ chat: CHAT, after: 'msg00000001' });
  });

  test('that was cut goes on after the message before when its own was taken back meanwhile', async () => {
    const made = fresh(undefined, 250);
    startTurn(made, 1);
    made.pool.start(ASK);
    startTurn(made, 2);
    await until(() => hasTurn(made.workers) && hasTurn(made.children));
    const child = only(made.children);
    const asked = made.turns.withdraw('msg00000002', CHAT, ALICE_ID);
    await until(() => child.sent.some((line) => line.t === 'drop'));
    only(made.workers).exit(1);
    await until(() => made.pool.count() === 0);
    child.say({ t: 'dropped', r: 'msg00000002', ok: true });
    expect(await asked).toBe(true);
    await until(() => hasTurn(made.workers, 1));
    expect(afters(made)).toEqual(['msg00000001']);
  });

  test('a report that waits in the queue moves to the message before when no session of the chat runs', async () => {
    const made = fresh();
    const sent = { author: ALICE_ID, prompt: 'Hello', from: ALICE };
    for (let at = 10; at < RUNNING_MAX + 10; at += 1) made.turns.start({ ...sent, id: `msgBusy00${String(at)}`, chat: `chatBusy0${String(at)}` });
    for (const id of ['msg00000001', 'msg00000002']) made.turns.hold({ ...sent, id, chat: CHAT });
    made.pool.start({ ...ASK, after: 'msg00000002' });
    await until(() => hasTurn(made.workers));
    finish(only(made.workers), 'Done here.');
    await until(() => made.saved.at(-1)?.running === false);
    await tick();
    expect(await made.turns.withdraw('msg00000002', CHAT, ALICE_ID)).toBe(true);
    only(made.children).exit(0);
    await until(() => hasTurn(made.children, RUNNING_MAX));
    const child = only(made.children, RUNNING_MAX);
    await until(() => heard(child).includes('Done here.'));
    for (const r of ['msg00000001', child.sent.at(-1)?.id]) {
      child.say({ t: 'part', r, n: 0, part: { type: 'text', text: 'Answer.' } });
      child.say({ t: 'done', r, state: 'done', error: null });
    }
    await until(() => made.followed.length === 1);
    expect(made.followed[0]).toMatchObject({ chat: CHAT, after: 'msg00000001' });
  });

  test('a chat has a limit, and a deleted chat stops its workers', async () => {
    const made = fresh();
    for (let at = 0; at < WORKERS_PER_CHAT; at += 1) made.pool.start(ASK);
    expect(() => made.pool.start(ASK)).toThrow('already has');
    made.pool.forget(CHAT);
    await until(() => made.workers.every((child) => lineOf(child, 'stop') !== undefined));
    expect(JSON.parse(readFileSync(made.file, 'utf8'))).toEqual({ version: 1, workers: [] });
  });
});
