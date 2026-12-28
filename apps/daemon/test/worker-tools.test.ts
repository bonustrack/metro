import { afterEach, describe, expect, test } from 'bun:test';
import { ApiError } from '@metro-labs/http/api-error';
import { workerOptions, workerStart, type CatalogDeps } from '../src/gateway/worker-catalog.ts';
import { runWorkerTool, setWorkerToolsHost, type WorkerToolsHost } from '../src/mcp/worker-tools.ts';

const STREAM = 'stream00001';
const TASK = { description: 'Count', prompt: 'Count the files.', model: 'gemini:gemini-4-neon' };
const started: unknown[] = [];

const HOST: WorkerToolsHost = {
  chatOf: (stream) => (stream === STREAM ? 'chat0000001' : null),
  options: () => Promise.resolve({ leaders: [], matches: [{ choice: TASK.model, name: 'Gemini 4 Neon', unavailable: null }, { choice: 'codex:gpt', name: 'GPT', unavailable: 'Signed out.' }], next: 20, notes: ['codex: note'] }),
  start: (call, ask) => {
    started.push([call, ask]);
    return Promise.resolve({ id: 'worker00001', choice: ask.model });
  },
  stop: (_, worker) => worker === 'worker00001',
};

const run = async (name: string, args: Record<string, unknown>, askers = ['user_01ALICE'], stream = STREAM): Promise<{ text: string; bad: boolean }> => {
  const result = await runWorkerTool(name, args, stream, askers);
  return { text: result.content.map((part) => part.text).join('\n'), bad: result.isError === true };
};

afterEach(() => {
  started.length = 0;
  setWorkerToolsHost(null);
});

describe('the worker tools', () => {
  test('list the models, start a worker for the one person of the turn, and stop it', async () => {
    setWorkerToolsHost(HOST);
    const list = (await run('worker_options', {})).text;
    for (const part of ['- gemini:gemini-4-neon: Gemini 4 Neon\n', 'not available now: Signed out.', 'offset 20', 'codex: note', 'worker_start {"description"']) expect(list).toContain(part);
    expect((await run('worker_start', TASK)).text).toStartWith('Worker worker00001 started on gemini:gemini-4-neon.');
    expect(started).toEqual([[{ stream: STREAM, by: 'user_01ALICE', chat: 'chat0000001' }, { title: 'Count', task: 'Count the files.', model: TASK.model }]]);
    expect((await run('worker_stop', { worker: 'worker00001' })).bad).toBe(false);
    expect((await run('worker_stop', { worker: 'other' })).bad).toBe(true);
  });

  test('refuse a worker, a turn of nobody or of two people, and an empty or too long task', async () => {
    setWorkerToolsHost(HOST);
    expect((await run('worker_start', TASK, ['a'], 'streamOther')).bad).toBe(true);
    for (const askers of [[], ['a', 'b']]) expect((await run('worker_start', TASK, askers)).bad).toBe(true);
    for (const bad of [{ prompt: '' }, { model: 3 }, { description: 'x'.repeat(81) }, { prompt: 'x'.repeat(60_001) }]) expect((await run('worker_start', { ...TASK, ...bad })).bad).toBe(true);
    expect(started).toEqual([]);
    expect((await run('worker_start', { task: 'Count' })).text).toContain('"model": "<choice>"');
    expect((await run('worker_stop', { id: 'worker00001' })).text).toContain('{"worker": "<id>"}');
  });

  test('say why Metro refused, and hide any other failure', async () => {
    setWorkerToolsHost({ ...HOST, start: () => Promise.reject(new ApiError('This chat already has 8 workers.', 429)) });
    expect(await run('worker_start', TASK)).toEqual({ text: 'This chat already has 8 workers.', bad: true });
    setWorkerToolsHost({ ...HOST, start: () => Promise.reject(new Error('secret detail')) });
    expect((await run('worker_start', TASK)).text).not.toContain('secret');
  });
});

describe('what the box asks the gateway about worker models', () => {
  const asked: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const deps = (status: number, data: unknown): CatalogDeps => ({
    url: () => 'https://gateway.test', token: () => 'standin',
    fetch: (url, init) => {
      asked.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return Promise.resolve(Response.json(data, { status }));
    },
  });

  test('names the chat and its person, and asks only for models of the runner', async () => {
    await workerOptions('chat0000001', 'user_01ALICE', 'neon', 0, deps(200, { matches: [] }));
    expect(asked[0]).toMatchObject({ url: 'https://gateway.test/v1/worker-models', headers: { 'x-metro-chat': 'chat0000001', 'x-metro-chat-users': 'user_01ALICE' }, body: { query: 'neon', offset: 0, runtimes: ['agy', 'codex'] } });
  });

  test('takes only a full start, and passes on a refusal in words', async () => {
    const start = { choice: TASK.model, connection: 'connGemini1', model: 'gemini-4-neon', runtime: 'agy' };
    expect(await workerStart('chat0000001', 'user_01ALICE', TASK.model, deps(200, start))).toEqual({ ...start } as never);
    await expect(workerStart('chat0000001', 'a', TASK.model, deps(200, { ...start, runtime: 'sh' }))).rejects.toThrow('Try again later');
    await expect(workerStart('chat0000001', 'a', TASK.model, deps(403, { error: { message: 'Not allowed.' } }))).rejects.toThrow('Not allowed.');
    await expect(workerStart('chat0000001', 'a', TASK.model, deps(500, { error: { message: 'inner' } }))).rejects.toThrow('Try again later');
  });
});
