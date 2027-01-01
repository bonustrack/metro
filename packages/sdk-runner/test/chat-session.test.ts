import { describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookCallback, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
const CONNECTOR_CALL = 'mcp__metro__tool_call';
import type { ChatPart } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { singleReply, type SessionLine } from '../src/chat-lines.ts';
import { ChatSession } from '../src/chat-session.ts';
import type { ChatMetro } from '../src/chat-metro.ts';
import type { SkillLoader } from '../src/chat-skill-load.ts';
import { runnerConfig, type RunnerConfig } from '../src/config.ts';
import type { OpenSession } from '../src/runner.ts';
import { projectFolder } from '../src/session-store.ts';

const ids = { uuid: 'u', session_id: 's' };
const LAUNCHED = 'Async agent launched successfully. The agent is working in the background.';

const state = (value: 'running' | 'idle'): SDKMessage => ({ type: 'system', subtype: 'session_state_changed', state: value, ...ids }) as never;
const lifecycle = (uuid: string): SDKMessage => ({ type: 'command_lifecycle', state: 'started', command_uuid: uuid, ...ids }) as never;
const text = (said: string, at = said): SDKMessage => ({ type: 'assistant', message: { id: `m-${at}`, content: [{ type: 'text', text: said }] }, parent_tool_use_id: null, ...ids }) as never;
const agentCall = (tool: string): SDKMessage => ({ type: 'assistant', message: { id: `m-${tool}`, content: [{ type: 'tool_use', id: tool, name: 'Agent', input: { description: 'Move the tracker', prompt: 'Move it.' } }] }, parent_tool_use_id: null, ...ids }) as never;
const toolCall = (tool: string): SDKMessage => ({ type: 'assistant', message: { id: `m-${tool}`, content: [{ type: 'tool_use', id: tool, name: 'Read', input: { file_path: '/a' } }] }, parent_tool_use_id: null, ...ids }) as never;
const toolResult = (tool: string, content: string): SDKMessage => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content }] }, parent_tool_use_id: null, ...ids }) as never;
const started = (task: string, tool: string): SDKMessage => ({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: tool, description: 'Move the tracker', is_backgrounded: true, ...ids }) as never;
const level = (...tasks: [string, string][]): SDKMessage => ({ type: 'system', subtype: 'background_tasks_changed', tasks: tasks.map(([task_id, task_type]) => ({ task_id, task_type, description: 'd' })), ...ids }) as never;
const ended = (task: string, tool: string, status: 'completed' | 'failed' | 'stopped'): SDKMessage => ({ type: 'system', subtype: 'task_notification', task_id: task, tool_use_id: tool, status, output_file: '', summary: `worker ${status}`, ...ids }) as never;
const inner = (tool: string, report: string): SDKMessage => ({ type: 'assistant', message: { id: 'w', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: report } }] }, parent_tool_use_id: tool, ...ids }) as never;
const result = (uuids: string[] | null, extra: Record<string, unknown> = {}): SDKMessage =>
  ({ type: 'result', subtype: 'success', is_error: false, result: '', num_turns: 1, duration_ms: 1, ...(uuids === null ? {} : { user_message_uuid: uuids.at(-1), user_message_uuids: uuids }), ...extra, ...ids }) as never;
const failed = (uuids: string[] | null): SDKMessage => ({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['upstream went away'], num_turns: 1, duration_ms: 1, ...(uuids === null ? {} : { user_message_uuids: uuids }), ...ids }) as never;

class FakeSession {
  readonly inputs: SDKUserMessage[] = [];
  readonly stopped: string[] = [];
  closed = false;
  interrupts = 0;
  private readonly out: SDKMessage[] = [];
  private wake: (() => void) | null = null;
  readonly reading: Promise<void>;

  constructor(prompt: AsyncIterable<SDKUserMessage>) {
    this.reading = this.read(prompt);
  }

  private async read(prompt: AsyncIterable<SDKUserMessage>): Promise<void> {
    for await (const message of prompt) this.inputs.push(message);
  }

  uuid(n: number): string {
    return this.inputs[n]?.uuid ?? 'missing';
  }

  turn(n: number, ...messages: SDKMessage[]): void {
    this.send(state('running'), lifecycle(this.uuid(n)), ...messages, result([this.uuid(n)]), state('idle'));
  }

  send(...messages: SDKMessage[]): void {
    this.out.push(...messages);
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    for (;;) {
      const next = this.out.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => { this.wake = resolve; });
      this.wake = null;
    }
  }

  readonly headers: [number, unknown][] = [];

  applyFlagSettings(settings: { env?: unknown }): Promise<void> {
    if (settings.env !== undefined) this.headers.push([this.inputs.length, settings.env]);
    return Promise.resolve();
  }

  interrupt(): Promise<void> {
    this.interrupts += 1;
    return Promise.resolve();
  }

  stopTask(task: string): Promise<void> {
    this.stopped.push(task);
    return Promise.resolve();
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }
}

const cfg = runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME: '/home/agent' }, '/');
const METRO_CONFIG = { type: 'sdk', name: 'metro', instance: null as never } as const;
const ask = (id: string, prompt = 'Move the tracker please') => ({ id, chat: null, messages: [{ prompt, from: { name: 'Less', email: 'less@example.com' }, files: [], missing: [], asides: [] }], resume: null, effort: null, model: null });

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

type Done = Extract<SessionLine, { t: 'done' }>;

function harness(timing: Record<string, number> = {}, first = 'Move the tracker please', load: SkillLoader = () => Promise.resolve(null)) {
  const out: SessionLine[] = [];
  let fake: FakeSession | null = null;
  let opened: Options | null = null;
  const open: OpenSession = ({ prompt, options }) => {
    fake = new FakeSession(prompt);
    opened = options;
    return fake as never;
  };
  const signal = new AbortController().signal;
  const before = (tool: string, id: string, agent?: string): Promise<unknown> => {
    const matcher = (opened?.hooks?.PreToolUse ?? []).find((entry) => (tool.startsWith('mcp__metro__') ? entry.matcher === 'mcp__metro__.*' : entry.matcher?.split('|').includes(tool)));
    const hook: HookCallback | undefined = matcher?.hooks[0];
    if (hook === undefined) throw new Error(`no hook for ${tool}`);
    return hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { prompt: 'p' }, tool_use_id: id, session_id: 's', transcript_path: '', cwd: '', ...(agent === undefined ? {} : { agent_id: agent }) } as never, id, { signal });
  };
  const metro = { closed: 0, cfg: null as RunnerConfig | null, stream: undefined as string | undefined };
  const link: ChatMetro = { tools: { config: METRO_CONFIG, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined }, call: () => Promise.reject(new Error('no computer')), close: () => { metro.closed += 1; } };
  const session = new ChatSession((line) => out.push(line), open, { quietMs: 20, noticeMs: 60, ...timing }, load, () => Promise.resolve('# Memory\nFrom Metro.'), undefined, (given, stream) => { metro.cfg = given; metro.stream = stream; return Promise.resolve(link); });
  const running = session.run(cfg, ask('m1', first));
  const ready = async (): Promise<FakeSession> => {
    await until(() => fake !== null && fake.inputs.length > 0, 'the first message');
    if (fake === null) throw new Error('no session');
    return fake;
  };
  const done = (r: string): Done | undefined => out.find((line): line is Done => line.t === 'done' && 'r' in line && line.r === r);
  const said = (r: string): string => out.map((line) => ('r' in line && line.r === r ? (line.t === 'delta' ? line.d : line.t === 'part' && line.part.type === 'text' ? line.part.text : '') : '')).join('');
  const parts = (r: string): ChatPart[] => out.flatMap((line) => ('r' in line && line.r === r && line.t === 'part' ? [line.part] : []));
  const posts = (): string[] => out.flatMap((line) => (line.t === 'post' ? [line.r] : []));
  const idle = (): boolean => out.some((line) => line.t === 'idle');
  const asked = (id: string): string[] | undefined => out.flatMap((line) => (line.t === 'call' && line.id === id ? [line.of] : []))[0];
  return { out, session, running, ready, done, said, parts, posts, idle, before, asked, metro, opened: () => opened };
}

describe('a chat session replies at once and posts what its workers bring later', () => {
  test("a reply's tokens are its last model call's input plus all it wrote, the way the SDK counts a worker, and none when the SDK gives no count", async () => {
    const h = harness();
    const s = await h.ready();
    const call = (usage: Record<string, number>, parent: string | null = null): SDKMessage => ({ type: 'stream_event', event: { type: 'message_start', message: { usage } }, parent_tool_use_id: parent, ...ids }) as never;
    const late = (usage: Record<string, number>): SDKMessage => ({ type: 'stream_event', event: { type: 'message_delta', usage }, parent_tool_use_id: null, ...ids }) as never;
    const usage = { input_tokens: 9_999, cache_creation_input_tokens: 9_999, cache_read_input_tokens: 9_999, output_tokens: 50, service_tier: 'standard', odd: -9 };
    const first = [call({ input_tokens: 120, cache_creation_input_tokens: 30, cache_read_input_tokens: 4_000 }), text('One.'), call({ input_tokens: 90_000 }, 'tool_w')];
    const last = [call({ input_tokens: 0 }), late({ input_tokens: 200, cache_read_input_tokens: 5_000, output_tokens: 7 }), text('Hello.')];
    s.send(state('running'), lifecycle(s.uuid(0)), ...first, ...last, result([s.uuid(0)], { usage }), state('idle'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.done('m1')).toMatchObject({ state: 'done', error: null, tokens: 5_250 });
    h.session.turn(ask('m2', 'Again.'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.turn(1, text('Hi.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect(h.done('m2')).not.toHaveProperty('tokens');
    h.session.end();
    await h.running;
    const bare = harness();
    const quiet = await bare.ready();
    quiet.turn(0, text('Hello.'));
    await until(() => bare.done('m1') !== undefined, 'the reply');
    expect(bare.done('m1')).not.toHaveProperty('tokens');
    bare.session.end();
    await bare.running;
  });

  test('the reply ends as soon as the person is answered, the worker keeps running, and its result comes later as a post', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('I started a worker.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.done('m1')).toMatchObject({ state: 'done', error: null });
    expect(h.parts('m1').filter((part) => part.type === 'tool').at(-1)).toMatchObject({ result: null, ok: null, worker: 'w1' });
    expect(h.out).toContainEqual({ t: 'workers', workers: [{ id: 'tool_w', worker: 'w1' }] });
    await Bun.sleep(60);
    expect(s.closed).toBe(false);
    expect(h.idle()).toBe(false);
    s.send(inner('tool_w', 'Moved 42 rows.'), level(), ended('w1', 'tool_w', 'completed'), state('running'), text('The tracker moved: 42 rows.'), result(null), state('idle'));
    await until(() => h.idle(), 'idle');
    const [post = ''] = h.posts();
    expect(h.parts(post).some((part) => part.type === 'tool')).toBe(false);
    expect(h.out).toContainEqual({ t: 'revise', r: 'm1', n: 0, part: expect.objectContaining({ type: 'tool', id: 'tool_w', result: 'Moved 42 rows.', ok: true }) });
    expect(h.said(post)).toBe('The tracker moved: 42 rows.');
    expect(h.done(post)?.state).toBe('done');
    h.session.end();
    await h.running;
    expect(s.closed).toBe(true);
  });

  test('a worker resumed with SendMessage runs again on its first card, and its new report replaces the old one', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('I started a worker.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    s.send(inner('tool_w', 'First pass.'), level(), ended('w1', 'tool_w', 'completed'), state('running'), text('First pass done.'), result(null), state('idle'));
    await until(() => h.idle(), 'idle');
    h.session.turn(ask('m2', 'Try again.'));
    await until(() => s.inputs.length === 2, 'the second message');
    const resume = { type: 'assistant', message: { id: 'm-tool_s', content: [{ type: 'tool_use', id: 'tool_s', name: 'SendMessage', input: { to: 'w1', message: 'Try again.' } }] }, parent_tool_use_id: null, ...ids } as never;
    s.turn(1, resume, started('w1', 'tool_s'), level(['w1', 'local_agent']), toolResult('tool_s', 'Message sent.'), text('I asked the worker again.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect(h.out).toContainEqual({ t: 'workers', workers: [expect.objectContaining({ id: 'tool_w', worker: 'w1' })] });
    s.send(inner('tool_s', 'Second pass.'), level(), ended('w1', 'tool_s', 'completed'));
    await until(() => h.out.some((line) => line.t === 'revise' && line.part.type === 'tool' && line.part.result === 'Second pass.'), 'the new report');
    expect(h.out.filter((line) => line.t === 'workers').at(-1)).toEqual({ t: 'workers', workers: [] });
    h.session.end();
    await h.running;
  });

  test('a message sent while workers run goes into the same session and gets its own reply', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'));
    await until(() => h.done('m1') !== undefined, 'the first reply');
    h.session.turn(ask('m2', 'Status?'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.turn(1, text('Still working on it.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect(h.said('m2')).toBe('Still working on it.');
    expect(h.said('m1')).toBe('Started.');
    h.session.end();
    await h.running;
  });

  test('each message is checked on its own: an answered message stays done, the next one that says nothing gets one more ask', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Here you go.'));
    await until(() => h.done('m1') !== undefined, 'the first reply');
    h.session.turn(ask('m2', 'And this?'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.turn(1);
    await until(() => s.inputs.length === 3, 'the second ask');
    expect(String(s.inputs[2]?.message.content)).toStartWith('Metro: ');
    s.turn(2, text('Sorry: this too.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect([h.done('m1')?.state, h.done('m2')?.state, h.said('m2')]).toEqual(['done', 'done', 'Sorry: this too.']);
    h.session.end();
    await h.running;
  });

  test('an error in a later turn never marks an answered reply, and an error result ends only its own reply while workers run', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'));
    await until(() => h.done('m1') !== undefined, 'the first reply');
    h.session.turn(ask('m2', 'Status?'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.send(state('running'), lifecycle(s.uuid(1)), failed([s.uuid(1)]), state('idle'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect([h.done('m1')?.state, h.done('m2')?.state, s.closed]).toEqual(['done', 'error', false]);
    s.send(level(), ended('w1', 'tool_w', 'completed'), state('running'), text('Half of it.'), failed(null), state('idle'));
    await until(() => h.idle(), 'idle');
    const [post = ''] = h.posts();
    expect([h.done('m1')?.state, h.done(post)?.state]).toEqual(['done', 'error']);
    h.session.end();
    await h.running;
  });

  test('an answer that comes after 300 parts still counts, so the person is not asked again', async () => {
    const h = harness();
    const s = await h.ready();
    const calls = Array.from({ length: 300 }, (_, i) => toolCall(`t${String(i)}`));
    s.turn(0, ...calls, text('All read.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.done('m1')?.state).toBe('done');
    expect(s.inputs).toHaveLength(1);
    h.session.end();
    await h.running;
  });

  test('a turn of a worker notice or a stale notice is never taken as the answer to the person, with or without a uuid', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), result(null, { num_turns: 0 }), text('Worker notice seen.', 'n1'), result(null));
    await Bun.sleep(30);
    expect(h.done('m1')).toBeUndefined();
    s.turn(0, text('Here is the status.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.said('m1')).toBe('Here is the status.');
    expect(h.said(h.posts()[0] ?? '')).toBe('Worker notice seen.');
    h.session.end();
    await h.running;
  });

  test('an empty answer gets one more ask, and still nothing ends the reply as an error, never an empty reply', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('No response requested.'));
    await until(() => s.inputs.length === 2, 'the second ask');
    s.turn(1);
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.done('m1')).toMatchObject({ state: 'error', error: 'The agent did not answer this message. Send it again.' });
    expect(JSON.stringify(h.out)).not.toContain('No response requested');
    h.session.end();
    await h.running;
  });

  test('an agent that answers a person with a pass is asked once more, and a second pass is an error, never silence', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('[pass]', 'p1'));
    await until(() => s.inputs.length === 2, 'the second ask');
    expect(JSON.stringify(s.inputs[1]?.message.content)).toContain('Answer them now, here.');
    s.turn(1, text('On it.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.done('m1')).toMatchObject({ state: 'done', error: null });
    h.session.turn(ask('m2', 'And now?'));
    await until(() => s.inputs.length === 3, 'the second message');
    s.turn(2, text('[pass]', 'p2'));
    await until(() => s.inputs.length === 4, 'the last ask');
    s.turn(3, text('**[pass]**', 'p3'));
    await until(() => h.done('m2') !== undefined, 'the error');
    expect(h.done('m2')).toMatchObject({ state: 'error', error: 'The agent did not answer this message. Send it again.' });
    expect(h.said('m1')).toBe('On it.');
    expect(JSON.stringify(h.out).toLowerCase()).not.toContain('[pass]');
    h.session.end();
    await h.running;
  });

  test('a run of a channel may pass or say nothing: Metro reads its words as they are and never asks again', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Hello.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    h.session.turn({ ...ask('r1', 'Metro: new messages.'), quiet: true });
    await until(() => s.inputs.length === 2, 'the run');
    s.turn(1, text('[pass]', 'p1'));
    await until(() => h.done('r1') !== undefined, 'the pass');
    expect(h.said('r1')).toBe('[pass]');
    h.session.turn({ ...ask('r2', 'Metro: new messages.'), quiet: true });
    await until(() => s.inputs.length === 3, 'the second run');
    s.turn(2);
    await until(() => h.done('r2') !== undefined, 'the empty run');
    expect([h.done('r1')?.state, h.done('r2')?.state]).toEqual(['done', 'done']);
    expect(s.inputs).toHaveLength(3);
    h.session.end();
    await h.running;
  });

  test('stop ends the current turn only: what waits is dropped, the workers are spared and the session lives on', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED));
    await until(() => h.parts('m1').length > 0, 'the worker row');
    h.session.turn(ask('m2'));
    h.session.stop();
    expect(h.done('m2')).toMatchObject({ state: 'stopped', error: null });
    expect(s.interrupts).toBe(1);
    s.send(result([s.uuid(0)], { subtype: 'error_during_execution', is_error: true, errors: [] }), state('idle'));
    await until(() => h.done('m1') !== undefined, 'the stopped reply');
    expect(h.done('m1')?.state).toBe('stopped');
    expect([s.closed, s.stopped, s.inputs.length]).toEqual([false, [], 1]);
    h.session.stopWorkers();
    expect(s.stopped).toEqual(['w1']);
    h.session.end();
    await h.running;
  });

  test('send now interrupts the current turn for the next waiting message only, keeps the others in order and spares the workers', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Half way.'));
    await until(() => h.said('m1') === 'Half way.', 'the first words');
    h.session.turn(ask('m2', 'Second.'));
    h.session.turn(ask('m3', 'Third.'));
    h.session.now('m3');
    h.session.now('nobody');
    expect(s.interrupts).toBe(0);
    h.session.now('m2');
    h.session.now('m2');
    expect(s.interrupts).toBe(1);
    s.send(result([s.uuid(0)], { subtype: 'error_during_execution', is_error: true, errors: [] }), state('idle'));
    await until(() => s.inputs.length === 2, 'the hurried message');
    expect([h.done('m1')?.state, h.said('m1'), h.done('m2'), h.done('m3')]).toEqual(['stopped', 'Half way.', undefined, undefined]);
    expect(JSON.stringify(s.inputs[1]?.message.content)).toContain('Second.');
    s.turn(1, text('Second answered.'));
    await until(() => s.inputs.length === 3, 'the third message');
    expect(JSON.stringify(s.inputs[2]?.message.content)).toContain('Third.');
    s.turn(2, text('Third answered.'));
    await until(() => h.done('m3') !== undefined, 'the third reply');
    expect([h.done('m2')?.state, h.done('m3')?.state, s.stopped, s.closed]).toEqual(['done', 'done', [], false]);
    h.session.now('m3');
    expect(s.interrupts).toBe(1);
    h.session.end();
    await h.running;
  });

  test('a waiting message that is taken back never reaches Claude, and the reply in progress and the message behind it go on', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), text('Half way.'));
    await until(() => h.said('m1') === 'Half way.', 'the first words');
    for (const [id, prompt] of [['m2', 'Second.'], ['m3', 'Third.']] as const) h.session.turn(ask(id, prompt));
    expect(['m1', 'nobody', 'm2', 'm2'].map(h.session.drop)).toEqual([false, false, true, false]);
    expect(s.interrupts).toBe(0);
    s.send(result([s.uuid(0)]), state('idle'));
    await until(() => s.inputs.length === 2, 'the third message');
    expect(JSON.stringify(s.inputs[1]?.message.content)).toContain('Third.');
    expect(h.session.drop('m3')).toBe(false);
    s.turn(1, text('Third answered.'));
    await until(() => h.done('m3') !== undefined, 'the third reply');
    expect([h.done('m1')?.state, h.said('m1'), h.done('m2'), h.said('m3')]).toEqual(['done', 'Half way.', undefined, 'Third answered.']);
    h.session.turn(ask('m2', 'Second again.'));
    await until(() => s.inputs.length === 3, 'the message sent again');
    s.turn(2, text('Second answered.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect([h.said('m2'), h.session.drop('m2')]).toEqual(['Second answered.', false]);
    h.session.end();
    await h.running;
  });

  test('a message taken back as the turn before it ends is either gone or answered, never both', async () => {
    for (const late of [false, true]) {
      const h = harness();
      const s = await h.ready();
      s.send(state('running'), lifecycle(s.uuid(0)), text('Hello.'));
      await until(() => h.said('m1') === 'Hello.', 'the first words');
      h.session.turn(ask('m2', 'Second.'));
      s.send(result([s.uuid(0)]), state('idle'));
      if (late) await until(() => h.done('m1') !== undefined && s.inputs.length === 2, 'the second message');
      expect(h.session.drop('m2')).toBe(!late);
      await until(() => h.done('m1') !== undefined, 'the first reply');
      if (late) s.turn(1, text('Second answered.'));
      await until(h.idle, 'the quiet session');
      expect([s.inputs.length, h.said('m2'), h.done('m2')?.state]).toEqual(late ? [2, 'Second answered.', 'done'] : [1, '', undefined]);
      h.session.end();
      await h.running;
    }
  });

  test('a message can be taken back before the session opens, and after Send now was asked for it', async () => {
    const h = harness();
    h.session.turn(ask('m2', 'Second.'));
    expect(['m1', 'm2'].map(h.session.drop)).toEqual([false, true]);
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), text('Half way.'));
    await until(() => h.said('m1') === 'Half way.', 'the first words');
    for (const [id, prompt] of [['m3', 'Third.'], ['m4', 'Fourth.']] as const) h.session.turn(ask(id, prompt));
    h.session.now('m3');
    expect([s.interrupts, h.session.drop('m3')]).toEqual([1, true]);
    s.send(result([s.uuid(0)], { subtype: 'error_during_execution', is_error: true, errors: [] }), state('idle'));
    await until(() => s.inputs.length === 2, 'the fourth message');
    s.turn(1, text('Fourth answered.'));
    await until(() => h.done('m4') !== undefined, 'the fourth reply');
    expect(h.out.flatMap((line) => (line.t === 'done' && 'r' in line ? [[line.r, line.state]] : []))).toEqual([['m1', 'stopped'], ['m4', 'done']]);
    h.session.end();
    await h.running;
  });

  test("a worker's approval never holds the person's next message: Claude Code says running, not idle, until the worker ends", async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), level(['w1', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    s.send({ type: 'system', subtype: 'session_state_changed', state: 'requires_action', ...ids } as never, state('running'));
    await Bun.sleep(20);
    h.session.turn(ask('m2', 'Status?'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.turn(1, text('Still on it.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    h.session.end();
    await h.running;
  });

  test("stop on a message that waits behind a worker's post answers it as stopped and leaves the post and the worker alone", async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), level(['w1', 'local_agent'], ['w2', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    s.send(level(['w2', 'local_agent']), { type: 'system', subtype: 'init', ...ids } as never, text('Half done:', 'p1'));
    await until(() => h.posts().length > 0, 'the post');
    h.session.turn(ask('m2'));
    expect(s.inputs).toHaveLength(1);
    h.session.stop();
    expect([h.done('m2')?.state, s.interrupts, s.stopped, s.closed]).toEqual(['stopped', 0, [], false]);
    s.send(text(' 21 rows.', 'p2'), result(null), state('idle'));
    const [post = ''] = h.posts();
    await until(() => h.done(post) !== undefined, 'the post');
    expect([h.said(post), h.done(post)?.state]).toEqual(['Half done: 21 rows.', 'done']);
    h.session.end();
    await h.running;
  });

  test('a background shell keeps the session until it ends, and the turn about its end is posted', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('The tests run.'), level(['b1', 'local_bash']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    await Bun.sleep(60);
    expect([h.idle(), s.closed]).toEqual([false, false]);
    expect(h.out).toContainEqual({ t: 'shells', count: 1 });
    s.send(level(), ended('b1', 'tool_b', 'completed'), state('running'), text('All tests pass.'), result(null), state('idle'));
    await until(() => h.idle(), 'idle');
    expect(h.out.filter((line) => line.t === 'shells').at(-1)).toEqual({ t: 'shells', count: 0 });
    expect(h.said(h.posts()[0] ?? '')).toBe('All tests pass.');
    h.session.end();
    await h.running;
  });

  test('a shell that never ends stops holding the session after its limit', async () => {
    const h = harness({ shellMaxMs: 40 });
    const s = await h.ready();
    s.turn(0, text('The server runs.'), level(['b1', 'local_bash']));
    await until(() => h.idle(), 'idle');
    expect(h.out.filter((line) => line.t === 'shells').at(-1)).toEqual({ t: 'shells', count: 0 });
    h.session.end();
    await h.running;
  });

  test('a worker past its limit is stopped, and a post says so', async () => {
    const h = harness({ workerMaxMs: 40 });
    const s = await h.ready();
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'));
    await until(() => s.stopped.length > 0, 'the stop');
    expect(s.stopped).toEqual(['w1']);
    expect(h.said(h.posts()[0] ?? '')).toContain('Metro stopped the worker "Move the tracker" after 1 minute');
    h.session.end();
    await h.running;
  });

  test('a worker asks in a post, and the answer reaches it by id', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), started('w1', 'tool_w'), level(['w1', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    const asked = (h.session as unknown as { canUseTool: (tool: string, input: Record<string, unknown>, options: { signal: AbortSignal; agentID?: string }) => Promise<{ behavior: string }> }).canUseTool('Bash', { command: 'touch x' }, { signal: new AbortController().signal, agentID: 'w1' });
    await until(() => h.posts().length > 0, 'the post');
    const approval = h.parts(h.posts()[0] ?? '').find((part) => part.type === 'approval');
    expect(approval).toMatchObject({ type: 'approval', tool: 'Bash', state: 'waiting' });
    h.session.answer(approval?.type === 'approval' ? approval.id : '', true);
    expect((await asked).behavior).toBe('allow');
    h.session.end();
    await h.running;
  });

  test('an answer to a worker that comes after the turn ended closes the post, also while other workers run, and the next turn gets its own', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), started('w1', 'tool_w'), started('w2', 'tool_x'), level(['w1', 'local_agent'], ['w2', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    const asked = (h.session as unknown as { canUseTool: (tool: string, input: Record<string, unknown>, options: { signal: AbortSignal; agentID?: string }) => Promise<{ behavior: string }> }).canUseTool('Bash', { command: 'touch x' }, { signal: new AbortController().signal, agentID: 'w1' });
    await until(() => h.posts().length > 0, 'the post');
    const [post = ''] = h.posts();
    s.send(state('running'), text('The eyes are ready.'), result(null), state('idle'));
    await until(() => h.said(post).includes('The eyes are ready.'), 'the turn in the same post');
    expect(h.done(post)).toBeUndefined();
    const approval = h.parts(post).find((part) => part.type === 'approval');
    h.session.answer(approval?.type === 'approval' ? approval.id : '', true);
    expect((await asked).behavior).toBe('allow');
    await until(() => h.done(post) !== undefined, 'the end of the post');
    expect(h.done(post)).toMatchObject({ state: 'done' });
    s.send(state('running'), text('The body works.'), result(null), state('idle'));
    await until(() => h.posts().length === 2, 'a post of its own');
    expect(h.said(post)).not.toContain('The body works.');
    h.session.end();
    await h.running;
  });

  test('each permission prompt names the messages it works for: the reply it asks in on the main thread, the message that started a worker', async () => {
    const h = harness();
    const s = await h.ready();
    await h.before('Agent', 'tool_w');
    s.turn(0, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    h.session.turn(ask('m2', 'Status?'));
    await until(() => s.inputs.length === 2, 'the second message');
    const can = (h.session as unknown as { canUseTool: (tool: string, input: Record<string, unknown>, options: { signal: AbortSignal; agentID?: string }) => Promise<{ behavior: string }> }).canUseTool;
    const fromWorker = can('Bash', { command: 'touch x' }, { signal: new AbortController().signal, agentID: 'w1' });
    const fromMain = can('Write', { file_path: '/a' }, { signal: new AbortController().signal });
    await until(() => h.out.filter((line) => line.t === 'ask').length === 2, 'both asks');
    const asks = h.out.flatMap((line) => (line.t === 'ask' ? [line] : []));
    const waiting = [...h.parts(h.posts()[0] ?? ''), ...h.parts('m2')].flatMap((part) => (part.type === 'approval' ? [[part.id, part.tool]] : []));
    expect(asks.map((line) => [waiting.find(([id]) => id === line.id)?.[1], line.of]).sort()).toEqual([['Bash', ['m1']], ['Write', ['m2']]]);
    for (const line of asks) h.session.answer(line.id, false);
    expect([(await fromWorker).behavior, (await fromMain).behavior]).toEqual(['deny', 'deny']);
    h.session.end();
    await h.running;
  });

  test("a worker's approval that nobody answers is denied after its wait, and the post says so", async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), started('w1', 'tool_w'), level(['w1', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    const clock = setTimeout;
    const fast = ((step: () => void, ms?: number) => clock(step, ms === 30 * 60_000 ? 5 : ms)) as typeof setTimeout;
    globalThis.setTimeout = fast;
    try {
      const asked = (h.session as unknown as { canUseTool: (tool: string, input: Record<string, unknown>, options: { signal: AbortSignal; agentID?: string }) => Promise<{ behavior: string }> }).canUseTool('Bash', { command: 'touch x' }, { signal: new AbortController().signal, agentID: 'w1' });
      expect((await asked).behavior).toBe('deny');
    } finally {
      globalThis.setTimeout = clock;
    }
    expect(h.said(h.posts()[0] ?? '')).toBe('Metro denied Bash for a worker of this chat: nobody answered in 30 minutes.');
    h.session.end();
    await h.running;
  });

  test('a session kept after it said idle takes the next message into the same conversation, and once ended it takes none', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Here.'));
    await until(() => h.idle(), 'idle');
    expect(h.session.turn(ask('m2', 'And now?'))).toBe(true);
    await until(() => s.inputs.length === 2, 'the second message');
    s.turn(1, text('Now this.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    expect(h.said('m2')).toBe('Now this.');
    h.session.end();
    await h.running;
    expect(h.session.turn(ask('m3'))).toBe(false);
  });

  test('ending with workers running posts the note and leaves no process behind', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Started.'), level(['w1', 'local_agent']));
    await until(() => h.done('m1') !== undefined, 'the reply');
    h.session.end('Metro closed this chat session after 8 hours.');
    await h.running;
    expect(h.said(h.posts()[0] ?? '')).toBe('Metro closed this chat session after 8 hours.');
    expect(s.closed).toBe(true);
    await s.reading;
  });
});

describe('a daemon from before this change', () => {
  test('gets the first reply without tags, never a post, and the session ends with that reply', () => {
    const written: unknown[] = [];
    let ends = 0;
    const adapt = singleReply((value) => written.push(value), () => { ends += 1; });
    adapt({ t: 'session', id: 'x' });
    adapt({ t: 'part', r: '', n: 0, part: { type: 'text', text: 'Hi' } });
    adapt({ t: 'post', r: 'post0000001' });
    adapt({ t: 'part', r: 'post0000001', n: 0, part: { type: 'text', text: 'later' } });
    adapt({ t: 'workers', workers: [] });
    adapt({ t: 'done', r: '', state: 'done', error: null });
    expect(written).toEqual([{ t: 'session', id: 'x' }, { t: 'part', n: 0, part: { type: 'text', text: 'Hi' } }, { t: 'done', state: 'done', error: null }]);
    expect(ends).toBe(1);
  });
});

describe('a connector call is tied to the person whose message it works for', () => {
  test('two people in one live session: the main thread, a worker, a worker inside a worker and a post each name the right message', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), agentCall('tool_w'));
    await until(() => h.parts('m1').some((part) => part.type === 'tool'), 'the worker call');
    await h.before('Agent', 'tool_w');
    await h.before(CONNECTOR_CALL, 'call_m1');
    s.send(started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'), result([s.uuid(0)]), state('idle'));
    await until(() => h.done('m1') !== undefined, 'the first reply');
    h.session.turn({ ...ask('m2', 'Send my draft'), messages: [{ prompt: 'Send my draft', from: { name: 'Bob', email: 'bob@example.com' }, files: [], missing: [], asides: [] }] });
    await until(() => s.inputs.length === 2, 'the second message');
    s.send(state('running'), lifecycle(s.uuid(1)), text('On it.'));
    await until(() => h.said('m2') === 'On it.', 'the second turn');
    await h.before(CONNECTOR_CALL, 'call_m2');
    await h.before(CONNECTOR_CALL, 'call_w1', 'w1');
    await h.before('Agent', 'tool_n', 'w1');
    s.send(started('w2', 'tool_n'));
    await h.before(CONNECTOR_CALL, 'call_w2', 'w2');
    s.send(result([s.uuid(1)]), state('idle'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    s.send(level(), ended('w1', 'tool_w', 'completed'), state('running'), text('The draft went out.'));
    await until(() => h.posts().length === 1, 'the post');
    await h.before(CONNECTOR_CALL, 'call_post');
    s.send(result(null), state('idle'));
    expect([h.asked('call_m1'), h.asked('call_m2'), h.asked('call_w1'), h.asked('call_w2'), h.asked('call_post')]).toEqual([['m1'], ['m2'], ['m1'], ['m1'], ['m1']]);
    h.session.end();
    await h.running;
  });

  test('a post names only the person whose worker it reports on, never someone whose worker inside a worker ended earlier', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), agentCall('tool_a'));
    await until(() => h.parts('m1').some((part) => part.type === 'tool'), 'the worker call');
    await h.before('Agent', 'tool_a');
    s.send(started('wA', 'tool_a'), level(['wA', 'local_agent']), toolResult('tool_a', LAUNCHED), text('Started.'), result([s.uuid(0)]), state('idle'));
    await until(() => h.done('m1') !== undefined, 'the first reply');
    await h.before('Agent', 'tool_inner', 'wA');
    s.send(started('wInner', 'tool_inner'), ended('wInner', 'tool_inner', 'completed'));
    h.session.turn(ask('m2', 'Start mine'));
    await until(() => s.inputs.length === 2, 'the second message');
    s.send(state('running'), lifecycle(s.uuid(1)), agentCall('tool_b'));
    await until(() => h.parts('m2').some((part) => part.type === 'tool'), 'the second worker call');
    await h.before('Agent', 'tool_b');
    s.send(started('wB', 'tool_b'), toolResult('tool_b', LAUNCHED), text('Started yours.'), result([s.uuid(1)]), state('idle'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    s.send(ended('wB', 'tool_b', 'completed'), state('running'), text('Your worker is done.'));
    await until(() => h.posts().length === 1, 'the post');
    await h.before(CONNECTOR_CALL, 'call_post_b');
    s.send(result(null), state('idle'));
    expect(h.asked('call_post_b')).toEqual(['m2']);
    h.session.end();
    await h.running;
  });
});

describe('a message that starts with /', () => {
  const tag = (body: string): string => `<chat-message from="Less" email="less@example.com" verified="true">\n${body}\n</chat-message>`;

  test("loads that skill with the skill tool, Metro's own or the organization's, after the tag, on the first message and on later ones, and an unknown one reads as text", async () => {
    const loads: [string, string][] = [];
    const load: SkillLoader = (name, args) => {
      loads.push([name, args]);
      return Promise.resolve(name === 'nosuch' ? null : `Skill ${name}, from metro.box.\n\nDo it for ${args}.`);
    };
    const h = harness({}, '/report Q3 sales', load);
    const s = await h.ready();
    const loaded = (name: string, args: string): string => `Metro loaded the skill ${name} with the skill tool, because the person asked for /${name}:\n\nSkill ${name}, from metro.box.\n\nDo it for ${args}.`;
    expect(s.inputs[0]?.message.content).toEqual([{ type: 'text', text: tag('/report Q3 sales') }, { type: 'text', text: loaded('report', 'Q3 sales') }]);
    s.turn(0, text('Here is the report.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect([h.done('m1')?.state, h.said('m1')]).toEqual(['done', 'Here is the report.']);
    h.session.turn(ask('m2', '/nosuch thing'));
    await until(() => s.inputs.length === 2, 'the second message');
    expect(s.inputs[1]?.message.content).toBe(tag('/nosuch thing'));
    s.turn(1, text('Done.'));
    await until(() => h.done('m2') !== undefined, 'the second reply');
    h.session.turn(ask('m3', '/stage new channel'));
    await until(() => s.inputs.length === 3, 'the third message');
    expect(s.inputs[2]?.message.content).toEqual([{ type: 'text', text: tag('/stage new channel') }, { type: 'text', text: loaded('stage', 'new channel') }]);
    expect(loads).toEqual([['report', 'Q3 sales'], ['nosuch', 'thing'], ['stage', 'new channel']]);
    h.session.end();
    await h.running;
  });
});

describe('the model or effort picked for a message', () => {
  test('switches the session headers before each later message whose choice differs, also while a worker still runs', async () => {
    const base = process.env.ANTHROPIC_CUSTOM_HEADERS;
    process.env.ANTHROPIC_CUSTOM_HEADERS = 'x-metro-key: mk_x';
    const pick = { connection: 'connAAAAAAA', model: 'gpt-6.3' };
    try {
      const h = harness();
      const s = await h.ready();
      s.turn(0, text('Hi.'));
      await until(() => h.done('m1') !== undefined, 'the first reply');
      h.session.turn({ ...ask('m2'), model: pick });
      await until(() => s.inputs.length === 2, 'the second message');
      s.turn(1, agentCall('tool_w'), started('w1', 'tool_w'), level(['w1', 'local_agent']), toolResult('tool_w', LAUNCHED), text('Started.'));
      await until(() => h.done('m2') !== undefined, 'the second reply');
      h.session.turn(ask('m3'));
      await until(() => s.inputs.length === 3, 'the third message');
      s.turn(2, text('Still working.'));
      await until(() => h.done('m3') !== undefined, 'the third reply');
      s.send(inner('tool_w', '42 rows.'), level(), ended('w1', 'tool_w', 'completed'), state('running'), text('Done: 42 rows.'), result(null), state('idle'));
      await until(() => h.idle(), 'idle');
      h.session.turn({ ...ask('m4'), effort: 'high' });
      await until(() => s.inputs.length === 4, 'the fourth message');
      expect(s.headers).toEqual([
        [1, { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: mk_x\nx-metro-model: connAAAAAAA/gpt-6.3' }],
        [2, { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: mk_x' }],
        [3, { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: mk_x\nx-metro-effort: high' }],
      ]);
      expect(process.env.ANTHROPIC_CUSTOM_HEADERS).toBe('x-metro-key: mk_x');
      h.session.end();
      await h.running;
    } finally {
      if (base === undefined) delete process.env.ANTHROPIC_CUSTOM_HEADERS;
      else process.env.ANTHROPIC_CUSTOM_HEADERS = base;
    }
  });
});

describe("Metro's tools in a chat", () => {
  test('come from an in-process server named metro, linked to the daemon before the session opens, and the link closes with the session', async () => {
    const h = harness();
    await h.ready();
    expect(h.metro.cfg).toBe(cfg);
    expect(h.opened()?.mcpServers?.metro).toBe(METRO_CONFIG);
    expect(Object.keys(h.opened()?.mcpServers ?? {})).toEqual(['metro', 'chat']);
    expect(h.metro.closed).toBe(0);
    h.session.end();
    await h.running;
    expect(h.metro.closed).toBeGreaterThan(0);
  });
});

describe('a question the agent asks the person', () => {
  type Asked = { behavior: string; message?: string; updatedInput?: Record<string, unknown> };
  const QUESTION = { question: 'Tea or coffee?', header: 'Drink', options: [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }], multiSelect: false };
  const INPUT = { questions: [QUESTION] };
  const canUse = (h: ReturnType<typeof harness>) => (h.session as unknown as { canUseTool: (tool: string, input: Record<string, unknown>, options: { signal: AbortSignal; agentID?: string }) => Promise<Asked> }).canUseTool;
  const questionCall: SDKMessage = { type: 'assistant', message: { id: 'm-q', content: [{ type: 'tool_use', id: 'tool_q', name: 'AskUserQuestion', input: INPUT }] }, parent_tool_use_id: null, ...ids } as never;
  const waitingIn = (h: ReturnType<typeof harness>, r: string): Extract<ChatPart, { type: 'approval' }> | undefined => h.parts(r).flatMap((part) => (part.type === 'approval' && part.state === 'waiting' ? [part] : [])).at(-1);

  test('shows as a question in the reply, not as a tool call, and the answers go back keyed by the question text', async () => {
    const h = harness();
    const s = await h.ready();
    s.send(state('running'), lifecycle(s.uuid(0)), text('One thing first.'), questionCall);
    await until(() => h.said('m1') !== '', 'the first words');
    const asked = canUse(h)('AskUserQuestion', INPUT, { signal: new AbortController().signal });
    await until(() => waitingIn(h, 'm1') !== undefined, 'the question');
    const part = waitingIn(h, 'm1');
    expect(part).toMatchObject({ tool: 'AskUserQuestion', questions: [QUESTION] });
    expect(h.out.find((line) => line.t === 'ask')).toMatchObject({ id: part?.id, of: ['m1'] });
    h.session.answer(part?.id ?? '', true, { 'Tea or coffee?': 'Tea', 'Something else?': 'ignored' });
    expect(await asked).toEqual({ behavior: 'allow', updatedInput: { questions: [QUESTION], answers: { 'Tea or coffee?': 'Tea' } } });
    s.send(toolResult('tool_q', 'The user answered: "Tea or coffee?"="Tea".'), text('Tea it is.'), result([s.uuid(0)]), state('idle'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    expect(h.parts('m1').some((one) => one.type === 'tool')).toBe(false);
    expect(h.parts('m1').findLast((one) => one.type === 'approval')).toMatchObject({ state: 'allowed', questions: [QUESTION], answers: { 'Tea or coffee?': 'Tea' } });
    h.session.end();
    await h.running;
  });

  test('skipped, answered without every answer, or stopped: the tool is denied with words the agent can act on, and the part says not answered', async () => {
    const h = harness();
    await h.ready();
    for (const [allow, answers] of [[false, null], [true, null], [true, { 'Another question?': 'Tea' }]] as const) {
      const asked = canUse(h)('AskUserQuestion', INPUT, { signal: new AbortController().signal });
      await until(() => waitingIn(h, 'm1') !== undefined, 'the question');
      const id = waitingIn(h, 'm1')?.id ?? '';
      h.session.answer(id, allow, answers);
      expect(await asked).toEqual({ behavior: 'deny', message: expect.stringContaining('did not answer this question') });
      expect(h.parts('m1').findLast((one) => one.type === 'approval' && one.id === id)).toMatchObject({ state: 'denied' });
      expect(h.parts('m1').findLast((one) => one.type === 'approval' && one.id === id)).not.toHaveProperty('answers');
    }
    const stopped = canUse(h)('AskUserQuestion', INPUT, { signal: new AbortController().signal });
    await until(() => waitingIn(h, 'm1') !== undefined, 'the last question');
    h.session.stop();
    expect((await stopped).behavior).toBe('deny');
    h.session.end();
    await h.running;
  });

  test('a worker never asks one, and a question Metro cannot show is refused at once: no part, nothing waits', async () => {
    const h = harness();
    await h.ready();
    const fromWorker = await canUse(h)('AskUserQuestion', INPUT, { signal: new AbortController().signal, agentID: 'w1' });
    expect(fromWorker).toEqual({ behavior: 'deny', message: expect.stringContaining('Only the main thread') });
    for (const questions of [undefined, [], [QUESTION, QUESTION], [{ ...QUESTION, options: [QUESTION.options[0]] }], Array.from({ length: 5 }, (_, n) => ({ ...QUESTION, question: `Q${String(n)}?` }))]) {
      expect(await canUse(h)('AskUserQuestion', { questions }, { signal: new AbortController().signal })).toEqual({ behavior: 'deny', message: expect.stringContaining('could not show this question') });
    }
    expect(h.out.some((line) => line.t === 'ask')).toBe(false);
    expect(h.parts('m1')).toEqual([]);
    expect(h.posts()).toEqual([]);
    h.session.end();
    await h.running;
  });

  test('answers sent to an ordinary approval change nothing: the tool runs with its own input', async () => {
    const h = harness();
    await h.ready();
    const asked = canUse(h)('Write', { file_path: '/a' }, { signal: new AbortController().signal });
    await until(() => waitingIn(h, 'm1') !== undefined, 'the approval');
    expect(waitingIn(h, 'm1')).not.toHaveProperty('questions');
    h.session.answer(waitingIn(h, 'm1')?.id ?? '', true, { 'Tea or coffee?': 'Tea' });
    expect(await asked).toEqual({ behavior: 'allow', updatedInput: { file_path: '/a' } });
    expect(h.parts('m1').findLast((one) => one.type === 'approval')).not.toHaveProperty('answers');
    h.session.end();
    await h.running;
  });
});

describe('the end of a background job the agent started reaches its session', () => {
  const content = (message: SDKUserMessage | undefined): string => (typeof message?.message.content === 'string' ? message.message.content : '');

  test('a job that ends becomes one Metro message whose answer is a post, never before the person turn ends', async () => {
    const h = harness();
    const s = await h.ready();
    expect(h.metro.stream).toBeUndefined();
    h.session.job({ id: 'job-1', status: 0, signal: null, ms: 1200 });
    expect(s.inputs).toHaveLength(1);
    s.turn(0, text('Started the export.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    await until(() => s.inputs.length === 2, 'the notice');
    expect(content(s.inputs[1])).toBe('Metro: the background job job-1 you started with bash ended with exit code 0 after 1 s. Read what it printed with bash_output (job_id "job-1") and go on with the work it was for.');
    h.session.job({ id: 'job-2', status: null, signal: 'SIGKILL', ms: 61000 });
    expect(s.inputs).toHaveLength(2);
    s.send(state('running'), text('The export is done.', 'j1'), result(null), state('idle'));
    await until(() => h.posts().length === 1, 'the post');
    await until(() => s.inputs.length === 3, 'the second notice');
    expect(content(s.inputs[2])).toContain('job-2 you started with bash was ended by signal SIGKILL after 61 s');
    const [post = ''] = h.posts();
    await until(() => h.done(post) !== undefined, 'the post');
    expect(h.said(post)).toBe('The export is done.');
    h.session.end();
    await h.running;
  });

  test('a resumed Claude Code session reads only what it missed on another model, and one that is gone starts from the whole chat', async () => {
    const home = mkdtempSync(join(tmpdir(), 'metro-chat-resume-'));
    const local = runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME: home }, '/');
    const kept = 'b1f0c2d4-1111-4222-8333-444455556666';
    mkdirSync(join(local.claudeDir, 'projects', projectFolder(local.cwd)), { recursive: true });
    writeFileSync(join(local.claudeDir, 'projects', projectFolder(local.cwd), `${kept}.jsonl`), '');
    const link: ChatMetro = { tools: { config: METRO_CONFIG, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined }, call: () => Promise.reject(new Error('no computer')), close: () => undefined };
    const said = (text: string) => ({ entries: [{ role: 'person' as const, name: 'Less', text, tools: [], calls: [] }], older: 0 });
    for (const [resume, shown, hidden] of [[kept, 'Asked on Codex', 'The whole chat'], ['c1f0c2d4-1111-4222-8333-444455556666', 'The whole chat', 'Asked on Codex']] as const) {
      let fake: FakeSession | null = null;
      const open: OpenSession = ({ prompt }) => {
        fake = new FakeSession(prompt);
        return fake as never;
      };
      const session = new ChatSession(() => undefined, open, { quietMs: 20, noticeMs: 60 }, () => Promise.resolve(null), () => Promise.resolve(''), () => Promise.resolve('ok'), () => Promise.resolve(link));
      const running = session.run(local, { ...ask('m1'), resume, history: said('The whole chat'), missed: said('Asked on Codex') });
      await until(() => (fake?.inputs.length ?? 0) > 0, 'the first message');
      const first = JSON.stringify(fake === null ? null : (fake as FakeSession).inputs[0]?.message.content);
      expect(first).toContain(shown);
      expect(first).not.toContain(hidden);
      session.end();
      await running;
    }
    rmSync(home, { recursive: true, force: true });
  });

  test('the session opens its Metro link on the turn stream Metro named for this process', async () => {
    let fake: FakeSession | null = null;
    let named: string | undefined;
    const link: ChatMetro = { tools: { config: METRO_CONFIG, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined }, call: () => Promise.reject(new Error('no computer')), close: () => undefined };
    const open: OpenSession = ({ prompt }) => {
      fake = new FakeSession(prompt);
      return fake as never;
    };
    const session = new ChatSession(() => undefined, open, { quietMs: 20, noticeMs: 60 }, () => Promise.resolve(null), () => Promise.resolve(''), undefined, (_given, stream) => { named = stream; return Promise.resolve(link); });
    const running = session.run(cfg, { ...ask('m1'), stream: 'strm0000001' });
    await until(() => fake !== null, 'the session');
    expect(named).toBe('strm0000001');
    session.end();
    await running;
  });

  test('a job that could not start says why, and a session that ended takes no notice', async () => {
    const h = harness();
    const s = await h.ready();
    s.turn(0, text('Tried.'));
    await until(() => h.done('m1') !== undefined, 'the reply');
    h.session.job({ id: 'job-3', status: null, signal: null, failed: 'no agent user', ms: 0 });
    await until(() => s.inputs.length === 2, 'the notice');
    expect(content(s.inputs[1])).toContain('job-3 you started with bash could not start as the agent (no agent user)');
    h.session.end();
    await h.running;
    h.session.job({ id: 'job-4', status: 0, signal: null, ms: 10 });
    expect(s.inputs).toHaveLength(2);
  });

  test('a session that fails tells the person why, and only a chat that is kept puts it in the log', async () => {
    const lines: unknown[] = [];
    const spy = spyOn(log, 'warn').mockImplementation((...args: unknown[]) => { lines.push(args); });
    class Failing extends FakeSession {
      override async *[Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
        yield state('running');
        throw new Error('bad input: pineapple');
      }
    }
    const link: ChatMetro = { tools: { config: METRO_CONFIG, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined }, call: () => Promise.reject(new Error('no computer')), close: () => undefined };
    try {
      for (const ephemeral of [true, false]) {
        const out: SessionLine[] = [];
        const claudeDir = mkdtempSync(join(tmpdir(), 'metro-failed-'));
        const session = new ChatSession((line) => out.push(line), ({ prompt }) => new Failing(prompt) as never, {}, () => Promise.resolve(null), () => Promise.resolve(''), undefined, () => Promise.resolve(link));
        await session.run({ ...cfg, claudeDir }, { ...ask('m1'), ephemeral });
        rmSync(claudeDir, { recursive: true, force: true });
        expect(out.find((line) => line.t === 'done')).toMatchObject({ state: 'error', error: expect.stringContaining('pineapple') });
        expect(JSON.stringify(lines).includes('pineapple')).toBe(!ephemeral);
        expect(JSON.stringify(lines)).toContain('the session failed');
      }
    } finally {
      spy.mockRestore();
    }
  });
});
