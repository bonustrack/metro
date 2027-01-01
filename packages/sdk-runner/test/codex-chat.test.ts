import { afterAll, describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexConfig, codexEnv, codexPlaces } from '../src/codex-config.ts';
import { choiceParams } from '../src/codex-start.ts';

const KEY = 'mrk_codex_chat_test_key_0000000000000000000000';
const CHAT = 'chatCodex01';
const ROOT = mkdtempSync(join(tmpdir(), 'metro-codex-chat-'));
const FAKE = join(import.meta.dir, 'fake-codex.ts');
const MAIN = join(import.meta.dir, '..', 'src', 'codex-main.ts');
const BIN = join(ROOT, 'codex');
const DEAD_PORT = 10000 + Math.floor(Math.random() * 19000);
const PICK = { connection: 'connCodex01', model: 'gpt-x' };

writeFileSync(BIN, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
chmodSync(BIN, 0o755);

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

type Line = Record<string, unknown>;

interface Run {
  lines: Line[];
  logged: () => string;
  send: (value: Line) => void;
  exited: Promise<number | null>;
  home: string;
}

let homes = 0;

function startChat(first: Line, more: Record<string, string> = {}): Run {
  homes += 1;
  const home = join(ROOT, `home-${String(homes)}`);
  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(DEAD_PORT)}/mcp`,
    METRO_AGENT_KEY: KEY,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(DEAD_PORT)}/gateway`,
    METRO_RUNNER_PICK: `${PICK.connection}/${PICK.model}`,
    METRO_RUNNER_EFFORT: 'low',
    METRO_CODEX_BIN: BIN,
    METRO_RUNNER_COMPUTER: 'base',
    ...more,
  };
  const child = spawn(process.execPath, [MAIN], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: Line[] = [];
  let held = '';
  child.stdout.on('data', (chunk: Buffer) => {
    held += chunk.toString('utf8');
    const parts = held.split('\n');
    held = parts.pop() ?? '';
    for (const part of parts) if (part.trim() !== '') lines.push(JSON.parse(part) as Line);
  });
  let logged = '';
  child.stderr.on('data', (chunk: Buffer) => { logged += chunk.toString('utf8'); });
  const exited = new Promise<number | null>((resolve) => { child.on('close', (code) => { resolve(code); }); });
  const send = (value: Line): void => { child.stdin.write(`${JSON.stringify(value)}\n`); };
  send(first);
  return { lines, logged: () => logged, send, exited, home: join(home, 'codex', CHAT) };
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const turn = (id: string, prompt: string, more: Line = {}): Line => ({ t: 'turn', id, chat: CHAT, prompt, from: { name: 'Ada', email: 'ada@example.com' }, resume: null, stream: 'streamAbc01', ...more });

const doneOf = (run: Run, id: string): Line | undefined => run.lines.find((line) => line.t === 'done' && line.r === id);

const textOf = (run: Run, id: string): string => run.lines.filter((line) => line.t === 'delta' && line.r === id).map((line) => String(line.d)).join('');

const dropped = (run: Run): unknown[][] => run.lines.filter((line) => line.t === 'dropped').map((line) => [line.r, line.ok]);

const toolsOf = (run: Run, id: string): Line[] =>
  run.lines.filter((line) => line.t === 'part' && line.r === id && (line.part as Line).type === 'tool').map((line) => line.part as Line);

function fakeLog(run: Run): Line[] {
  const file = join(run.home, 'fake.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Line) : [];
}

const requests = (run: Run, method: string): Line[] => fakeLog(run).flatMap((entry) => (entry.in !== undefined && (entry.in as Line).method === method ? [(entry.in as Line).params as Line] : []));

const inputText = (params: Line): string => (params.input as Line[]).map((input) => String(input.text ?? '')).join('\n');

async function ended(run: Run): Promise<void> {
  run.send({ t: 'end' });
  expect(await run.exited).toBe(0);
}

describe('a Codex chat process', () => {
  test('a private chat works from a temporary home and leaves no file, even when it is stopped by a closed pipe', async () => {
    const tmp = join(ROOT, 'private-tmp');
    mkdirSync(tmp);
    const run = startChat(turn('msg00000001', 'Hi', { ephemeral: true }), { TMPDIR: tmp });
    await until(() => run.lines.some((line) => line.t === 'idle'), 'idle');
    expect(textOf(run, 'msg00000001')).toBe('Hello there');
    const [home = ''] = readdirSync(tmp).filter((name) => name.startsWith('metro-private-'));
    expect(home).not.toBe('');
    expect(existsSync(run.home)).toBe(false);
    await ended(run);
    expect(readdirSync(tmp)).toEqual([]);
    expect(existsSync(join(run.home, 'fake.jsonl'))).toBe(false);
  });

  test('answers a message: the session, the streamed text, done with tokens, then idle', async () => {
    const run = startChat(turn('msg00000001', 'Hi'));
    await until(() => run.lines.some((line) => line.t === 'idle'), 'idle');
    expect(run.lines[0]).toEqual({ t: 'took', r: 'msg00000001' });
    expect(run.lines).toContainEqual({ t: 'session', id: 'codex:thread-new-0001' });
    expect(textOf(run, 'msg00000001')).toBe('Hello there');
    expect(doneOf(run, 'msg00000001')).toEqual({ t: 'done', state: 'done', error: null, tokens: 107, r: 'msg00000001' });
    const [started] = requests(run, 'thread/start');
    expect(String(started?.developerInstructions)).toContain('You are in a chat on metro.box');
    expect(String(started?.developerInstructions)).toContain("Metro's computer tools");
    expect(String(started?.developerInstructions)).toContain('background workers with worker_start');
    expect(String(started?.developerInstructions)).toContain('This holds in persistent mode too');
    const [first] = requests(run, 'turn/start');
    expect(first?.effort).toBe('low');
    expect(first?.model).toBe('gpt-x');
    expect(inputText(first ?? {})).toContain('<chat-message from="Ada" email="ada@example.com" verified="true">');
    await ended(run);
  });

  test('writes its own config with the headers and runs Codex with the key only in its environment', async () => {
    const run = startChat(turn('msg00000002', 'Hi'));
    await until(() => doneOf(run, 'msg00000002') !== undefined, 'done');
    const config = readFileSync(join(run.home, 'config.toml'), 'utf8');
    expect(config).not.toContain(KEY);
    expect(config).toContain(`base_url = "http://127.0.0.1:${String(DEAD_PORT)}/gateway/v1"`);
    expect(config).toContain('env_http_headers = { "x-metro-key" = "METRO_RUNNER_KEY" }');
    expect(config).toContain(`http_headers = { "x-metro-chat" = "${CHAT}", "x-metro-model" = "connCodex01/gpt-x" }`);
    expect(config).toContain('bearer_token_env_var = "METRO_RUNNER_KEY"');
    expect(config).toContain('http_headers = { "x-metro-chat" = "1", "x-metro-computer" = "codex", "x-metro-turn-stream" = "streamAbc01" }');
    for (const off of ['shell_tool = false', 'unified_exec = false', 'goals = false', '[tools.experimental_request_user_input]\nenabled = false', 'approval_policy = "never"']) expect(config).toContain(off);
    const started = fakeLog(run).find((entry) => entry.env !== undefined);
    expect(started?.argv).toEqual(['app-server']);
    const env = started?.env as Record<string, string>;
    expect(env.METRO_RUNNER_KEY).toBe(KEY);
    expect(env.CODEX_HOME).toBe(run.home);
    expect(env.HOME).toBe(run.home);
    expect(env.METRO_AGENT_KEY).toBeUndefined();
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    await ended(run);
  });

  test('resumes a known thread without the earlier messages, and starts a new one with them when the thread is gone', async () => {
    const history = [{ role: 'person', name: 'Ada', text: 'Earlier question', tools: [] }, { role: 'agent', name: null, text: 'Earlier answer', tools: ['mcp__metro__bash'] }];
    const missed = [{ role: 'person', name: 'Ada', text: 'Asked on Claude Code', tools: [] }];
    const kept = startChat(turn('msg00000003', 'Again', { resume: 'codex:thread-old-0001', history, missed }));
    await until(() => doneOf(kept, 'msg00000003') !== undefined, 'done');
    expect(requests(kept, 'thread/resume')[0]?.threadId).toBe('thread-old-0001');
    expect(requests(kept, 'thread/start')).toHaveLength(0);
    expect(kept.lines).toContainEqual({ t: 'session', id: 'codex:thread-old-0001' });
    expect(inputText(requests(kept, 'turn/start')[0] ?? {})).not.toContain('Earlier question');
    expect(inputText(requests(kept, 'turn/start')[0] ?? {})).toContain('Ada: Asked on Claude Code');
    await ended(kept);
    const lost = startChat(turn('msg00000004', 'Again', { resume: 'codex:thread-gone-0001', history, missed }));
    await until(() => doneOf(lost, 'msg00000004') !== undefined, 'done');
    expect(requests(lost, 'thread/start')).toHaveLength(1);
    expect(lost.lines).toContainEqual({ t: 'session', id: 'codex:thread-new-0001' });
    const text = inputText(requests(lost, 'turn/start')[0] ?? {});
    expect(text).toContain('<chat-history>');
    expect(text).toContain('Ada: Earlier question');
    expect(text).toContain('You: Earlier answer\n[tools: mcp__metro__bash]');
    expect(text).not.toContain('Asked on Claude Code');
    await ended(lost);
  });

  test("shows Metro's tool calls and the subagents' as parts, names who asked, and never streams a subagent's text", async () => {
    const run = startChat(turn('msg00000005', 'TOOL SUB'));
    await until(() => doneOf(run, 'msg00000005') !== undefined, 'done');
    const tools = toolsOf(run, 'msg00000005');
    const last = (id: string): Line | undefined => tools.filter((part) => part.id === id).at(-1);
    expect(last('call_1')).toEqual({ type: 'tool', id: 'call_1', name: 'mcp__metro__bash', input: '{"command":"ls"}', result: 'file.txt', ok: true });
    expect(last('collab_1')).toMatchObject({ name: 'spawn_agent', input: '{"prompt":"look around"}', ok: true });
    expect(last('call_sub')).toMatchObject({ name: 'mcp__metro__read_file', result: 'file.txt', ok: true });
    expect(run.lines).toContainEqual({ t: 'call', id: 'call_1', of: ['msg00000005'] });
    expect(run.lines).toContainEqual({ t: 'call', id: 'call_sub', of: ['msg00000005'] });
    expect(textOf(run, 'msg00000005')).toBe('Hello there');
    await ended(run);
  });

  test('a share_file call Metro answered puts the file right after its tool part, and a refused one shares nothing', async () => {
    const run = startChat(turn('msg00000013', 'SHARE it'));
    await until(() => doneOf(run, 'msg00000013') !== undefined, 'done');
    const tool = run.lines.find((line) => line.t === 'part' && line.r === 'msg00000013' && (line.part as { id?: string }).id === 'call_share');
    expect(run.lines.filter((line) => line.t === 'share')).toEqual([{ t: 'share', r: 'msg00000013', n: Number(tool?.n) + 1, path: '/home/agent/chart.png', name: 'chart.png', type: 'image/png' }]);
    await ended(run);
  });

  test('steers a message sent during a turn into it, and the rest of the turn answers that message', async () => {
    const run = startChat(turn('msg00000006', 'SLOW'));
    await until(() => textOf(run, 'msg00000006') === 'Working', 'the first words');
    run.send(turn('msg00000007', 'and this too', { resume: undefined }));
    await until(() => doneOf(run, 'msg00000007') !== undefined, 'the steered reply');
    expect(run.lines).toContainEqual({ t: 'took', r: 'msg00000007' });
    expect(requests(run, 'turn/steer')[0]?.expectedTurnId).toBe('turn-1');
    expect(requests(run, 'turn/start')).toHaveLength(1);
    expect(doneOf(run, 'msg00000006')).toMatchObject({ state: 'done' });
    expect(textOf(run, 'msg00000007')).toBe('Steered answer');
    expect(doneOf(run, 'msg00000007')).toMatchObject({ state: 'done', tokens: 107 });
    await ended(run);
  });

  test('a reply that had said nothing when the next message joined its turn ends without any words of its own', async () => {
    const run = startChat(turn('msg00000017', 'MUTE'));
    await until(() => requests(run, 'turn/start').length === 1, 'the turn');
    run.send(turn('msg00000018', 'and this too', { resume: undefined }));
    await until(() => doneOf(run, 'msg00000018') !== undefined, 'the steered reply');
    expect(doneOf(run, 'msg00000017')).toMatchObject({ state: 'done', error: null });
    expect(run.lines.filter((line) => line.r === 'msg00000017' && (line.t === 'part' || line.t === 'delta'))).toEqual([]);
    expect(textOf(run, 'msg00000018')).toBe('Steered answer');
    await ended(run);
  });

  for (const queued of [false, true]) {
    test(`a rejected start lets ${queued ? 'an already queued' : 'a later'} message run without replay or a retired turn's events`, async () => {
      const run = startChat(turn('msg00000014', 'REJECT'));
      try {
        if (queued) await until(() => run.lines.some((line) => line.t === 'took'), 'first message taken');
        else await until(() => doneOf(run, 'msg00000014') !== undefined, 'the rejection');
        run.send(turn('msg00000015', 'LATE'));
        await until(() => doneOf(run, 'msg00000015') !== undefined, 'the next answer');
        const taken = run.lines.findIndex((line) => line.t === 'took' && line.r === 'msg00000015');
        expect(taken).toBeGreaterThan(0);
        expect(taken < run.lines.findIndex((line) => line.t === 'done')).toBe(queued);
        expect(requests(run, 'turn/start').map(inputText)).toEqual([expect.stringContaining('REJECT'), expect.stringContaining('LATE')]);
        expect(run.lines.filter((line) => line.t === 'done')).toEqual([
          { t: 'done', r: 'msg00000014', state: 'error', error: expect.stringContaining('Start refused') },
          { t: 'done', r: 'msg00000015', state: 'done', error: null, tokens: 107 },
        ]);
        expect(textOf(run, 'msg00000015')).toBe('Hello there');
      } finally {
        await ended(run);
      }
    });
  }

  test('what Codex says when it refuses a message reaches the person, and the log only in a chat that is kept', async () => {
    for (const ephemeral of [true, false]) {
      const run = startChat(turn('msg00000014', 'REJECT', { ephemeral }));
      await until(() => doneOf(run, 'msg00000014') !== undefined, 'the rejection');
      expect(String(doneOf(run, 'msg00000014')?.error)).toContain('Start refused');
      await ended(run);
      await until(() => run.logged().includes('the turn start was not confirmed'), 'the log line');
      expect(run.logged().includes('Start refused')).toBe(!ephemeral);
    }
  });

  test('a stop interrupts the turn and ends its reply as stopped', async () => {
    const run = startChat(turn('msg00000008', 'SLOW'));
    await until(() => textOf(run, 'msg00000008') === 'Working', 'the first words');
    run.send({ t: 'stop' });
    await until(() => doneOf(run, 'msg00000008') !== undefined, 'the stopped reply');
    expect(requests(run, 'turn/interrupt')[0]).toEqual({ threadId: 'thread-new-0001', turnId: 'turn-1' });
    expect(doneOf(run, 'msg00000008')).toMatchObject({ state: 'stopped', error: null });
    await ended(run);
  });

  test('send now interrupts the turn for the next message that waits on another model, and a message that is not next changes nothing', async () => {
    const run = startChat(turn('msg00000016', 'SLOW'));
    await until(() => textOf(run, 'msg00000016') === 'Working', 'the first words');
    const other = { model: { connection: 'connCodex02', model: 'gpt-y' }, resume: undefined };
    run.send(turn('msg00000017', 'Next', other));
    run.send(turn('msg00000018', 'Last', other));
    await until(() => run.lines.filter((line) => line.t === 'took').length === 3, 'all three taken');
    run.send({ t: 'now', id: 'msg00000018' });
    await Bun.sleep(50);
    expect(requests(run, 'turn/interrupt')).toHaveLength(0);
    run.send({ t: 'now', id: 'msg00000017' });
    await until(() => doneOf(run, 'msg00000018') !== undefined, 'the last reply');
    expect(requests(run, 'turn/interrupt')).toEqual([{ threadId: 'thread-new-0001', turnId: 'turn-1' }]);
    expect(requests(run, 'turn/start').map(inputText)).toEqual([expect.stringContaining('SLOW'), expect.stringContaining('Next'), expect.stringContaining('Last')]);
    expect(run.lines.filter((line) => line.t === 'done').map((line) => [line.r, line.state])).toEqual([['msg00000016', 'stopped'], ['msg00000017', 'done'], ['msg00000018', 'done']]);
    await ended(run);
  });

  test('a waiting message that is taken back never reaches Codex, and the reply in progress and the message behind it go on', async () => {
    const run = startChat(turn('msg00000020', 'SLOW'));
    const other = { model: { connection: 'connCodex02', model: 'gpt-y' }, resume: undefined };
    run.send(turn('msg00000021', 'Too early'));
    run.send({ t: 'drop', id: 'msg00000021' });
    await until(() => textOf(run, 'msg00000020') === 'Working', 'the first words');
    run.send(turn('msg00000022', 'Second', other));
    run.send(turn('msg00000023', 'SLOW third', other));
    run.send({ t: 'drop' });
    for (const id of ['msg00000020', 'nobody', 'msg00000022', 'msg00000022']) run.send({ t: 'drop', id });
    await until(() => dropped(run).length === 5, 'the answers');
    expect(dropped(run)).toEqual([['msg00000021', true], ['msg00000020', false], ['nobody', false], ['msg00000022', true], ['msg00000022', false]]);
    expect(requests(run, 'turn/interrupt')).toHaveLength(0);
    run.send({ t: 'now', id: 'msg00000023' });
    await until(() => textOf(run, 'msg00000023') === 'Working', 'the third message');
    run.send({ t: 'drop', id: 'msg00000023' });
    await until(() => dropped(run).length === 6, 'the last answer');
    expect(dropped(run).at(-1)).toEqual(['msg00000023', false]);
    run.send({ t: 'stop' });
    await until(() => doneOf(run, 'msg00000023') !== undefined, 'the third reply');
    run.send(turn('msg00000022', 'Second again', other));
    await until(() => doneOf(run, 'msg00000022') !== undefined, 'the message sent again');
    expect(run.lines.filter((line) => line.t === 'done').map((line) => [line.r, line.state])).toEqual([['msg00000020', 'stopped'], ['msg00000023', 'stopped'], ['msg00000022', 'done']]);
    expect(requests(run, 'turn/start').map(inputText)).toEqual([expect.stringContaining('SLOW'), expect.stringContaining('SLOW third'), expect.stringContaining('Second again')]);
    expect(requests(run, 'turn/steer')).toHaveLength(0);
    await ended(run);
  });

  test('a message on its way into the running turn stays, and can be taken back once Codex refused it there', async () => {
    const run = startChat(turn('msg00000024', 'SLOW'));
    await until(() => textOf(run, 'msg00000024') === 'Working', 'the first words');
    run.send(turn('msg00000025', 'HELD'));
    await until(() => requests(run, 'turn/steer').length === 1, 'the message on its way');
    run.send({ t: 'drop', id: 'msg00000025' });
    await until(() => dropped(run).length === 1, 'the first answer');
    writeFileSync(join(run.home, 'refuse'), '');
    await until(() => run.logged().includes('a message could not join the running turn'), 'the refusal');
    run.send({ t: 'drop', id: 'msg00000025' });
    await until(() => dropped(run).length === 2, 'the second answer');
    expect(dropped(run)).toEqual([['msg00000025', false], ['msg00000025', true]]);
    run.send(turn('msg00000026', 'Next'));
    await until(() => doneOf(run, 'msg00000026') !== undefined, 'the next reply');
    expect(run.lines.filter((line) => line.t === 'done').map((line) => [line.r, line.state])).toEqual([['msg00000024', 'done'], ['msg00000026', 'done']]);
    expect([textOf(run, 'msg00000025'), textOf(run, 'msg00000026'), requests(run, 'turn/start').length]).toEqual(['', 'Steered answer', 1]);
    await ended(run);
  });

  test("a used-up plan ends the reply with the gateway's sentence, and a dying Codex ends it with an error", async () => {
    const failed = startChat(turn('msg00000009', 'FAIL'));
    await until(() => doneOf(failed, 'msg00000009') !== undefined, 'done');
    expect(doneOf(failed, 'msg00000009')).toMatchObject({ state: 'error', error: 'metro gateway: the ChatGPT plan of this account is used up until 18:00.' });
    await ended(failed);
    const dying = startChat(turn('msg00000010', 'DIE'));
    await until(() => doneOf(dying, 'msg00000010') !== undefined, 'done');
    expect(String(doneOf(dying, 'msg00000010')?.error)).toContain('Codex stopped before it finished this reply');
    expect(doneOf(dying, 'msg00000010')?.state).toBe('error');
    expect(await dying.exited).toBe(0);
  });

  test('asks once more when a turn ends without an answer, and a later message on another Codex model names it in the body', async () => {
    const run = startChat(turn('msg00000011', 'SILENT'));
    await until(() => doneOf(run, 'msg00000011') !== undefined, 'done');
    const starts = requests(run, 'turn/start');
    expect(starts).toHaveLength(2);
    expect(inputText(starts[1] ?? {})).toContain('Metro: your last turn ended without an answer');
    expect(textOf(run, 'msg00000011')).toBe('Hello there');
    run.send(turn('msg00000012', 'Hi', { model: { connection: 'connCodex02', model: 'gpt-y' }, effort: 'max' }));
    await until(() => doneOf(run, 'msg00000012') !== undefined, 'done');
    expect(requests(run, 'turn/start')[2]).toMatchObject({ model: 'connCodex02/gpt-y', effort: 'xhigh' });
    await ended(run);
  });
});

describe('a pass on Codex', () => {
  test('a person is asked for again and answered, while a run of a channel gives its pass as written, also in persistent mode', async () => {
    const run = startChat(turn('msg00000021', 'PASS', { effort: 'persistent' }), { METRO_RUNNER_PICK: 'connCodex01/gpt-6.3-astra' });
    await until(() => doneOf(run, 'msg00000021') !== undefined, 'done');
    expect(textOf(run, 'msg00000021')).toBe('Hello there');
    const before = requests(run, 'turn/start').length;
    run.send(turn('run00000022', 'PASS', { quiet: true, from: null, effort: 'persistent' }));
    await until(() => doneOf(run, 'run00000022') !== undefined, 'the run');
    expect(doneOf(run, 'run00000022')).toMatchObject({ state: 'done' });
    expect(textOf(run, 'run00000022')).toBe('[pass]');
    expect(requests(run, 'turn/start')).toHaveLength(before + 1);
    await ended(run);
  });
});

describe('a persistent Codex chat', () => {
  const ASTRA = { METRO_RUNNER_PICK: 'connCodex01/gpt-6.3-astra' };
  const checksOf = (run: Run): Line[] => requests(run, 'turn/start').filter((start) => inputText(start).startsWith('Metro: Persistent mode is on'));
  const idle = (run: Run): boolean => run.lines.some((line) => line.t === 'idle');

  test('a turn that ends with work left goes on in the same reply, and the closing check shows nothing', async () => {
    const run = startChat(turn('msg00000001', 'PLAN-ONE', { effort: 'persistent' }), ASTRA);
    await until(() => idle(run), 'idle');
    expect(checksOf(run)).toHaveLength(2);
    expect(checksOf(run)[0]).toMatchObject({ effort: 'persistent' });
    expect(toolsOf(run, 'msg00000001').length).toBeGreaterThan(0);
    expect(textOf(run, 'msg00000001')).toBe('Hello thereTested.');
    expect(run.lines.filter((line) => line.t === 'done')).toHaveLength(1);
    expect(doneOf(run, 'msg00000001')).toMatchObject({ state: 'done' });
    await ended(run);
  });

  test('another effort or a failed turn gets no check, and an agent that never finishes is asked 20 times at most', async () => {
    const low = startChat(turn('msg00000001', 'PLAN-ONE', { effort: 'high' }), ASTRA);
    const failed = startChat(turn('msg00000001', 'FAIL', { effort: 'persistent' }), ASTRA);
    const loop = startChat(turn('msg00000001', 'PLAN-LOOP', { effort: 'persistent' }), ASTRA);
    await until(() => [low, failed, loop].every(idle), 'idle');
    expect([low, failed, loop].map((run) => checksOf(run).length)).toEqual([0, 0, 20]);
    await Promise.all([low, failed, loop].map(ended));
  });

  test('a stop ends the reply during a check, and a new message joins it', async () => {
    const run = startChat(turn('msg00000001', 'PLAN-HOLD', { effort: 'persistent' }), ASTRA);
    await until(() => checksOf(run).length === 1, 'the check');
    run.send({ t: 'stop' });
    await until(() => idle(run), 'idle');
    expect(doneOf(run, 'msg00000001')).toMatchObject({ state: 'stopped' });
    expect(checksOf(run)).toHaveLength(1);
    run.send(turn('msg00000002', 'PLAN-HOLD', { effort: 'persistent' }));
    await until(() => checksOf(run).length === 2, 'the second check');
    run.send(turn('msg00000003', 'Still running?', { effort: 'persistent' }));
    await until(() => textOf(run, 'msg00000003') !== '', 'the steered answer');
    expect(doneOf(run, 'msg00000002')).toMatchObject({ state: 'done' });
    expect(textOf(run, 'msg00000003')).toBe('Steered answer');
    run.send({ t: 'stop' });
    await until(() => doneOf(run, 'msg00000003') !== undefined, 'done');
    await ended(run);
  });

  test('a turn about a background job is checked too, and a message joins it', async () => {
    const run = startChat(turn('msg00000001', 'PLAN-JOB', { effort: 'persistent' }), ASTRA);
    await until(() => idle(run), 'idle');
    run.send({ t: 'job', id: 'job-1', status: 0, signal: null, ms: 5 });
    await until(() => checksOf(run).length === 2, 'the check of the job turn');
    run.send(turn('msg00000002', 'Still running?', { effort: 'persistent' }));
    await until(() => textOf(run, 'msg00000002') !== '', 'the steered answer');
    expect(textOf(run, 'msg00000002')).toBe('Steered answer');
    await ended(run);
  });
});

describe('the Codex settings', () => {
  test('the config quotes every value and the environment keeps only what Codex needs', () => {
    const places = codexPlaces('/home/runner', CHAT);
    expect(places).toEqual({ home: `/home/runner/codex/${CHAT}`, work: `/home/runner/codex/${CHAT}/work` });
    expect(codexPlaces('/home/runner', '../etc').home).toMatch(/^\/home\/runner\/codex\/once-[A-Za-z0-9_-]{11}$/);
    const config = codexConfig({ gateway: 'http://10.0.0.1:8420/gateway', mcp: 'http://10.0.0.1:8420/mcp', chat: null, stream: null, pick: { connection: 'connCodex01', model: 'gpt-"x' } });
    expect(config).toContain('model = "gpt-\\"x"');
    expect(config).toContain('http_headers = { "x-metro-model" = "connCodex01/gpt-\\"x" }');
    expect(config).toContain('http_headers = { "x-metro-chat" = "1", "x-metro-computer" = "codex" }');
    expect(codexEnv({ PATH: '/bin', METRO_AGENT_KEY: KEY, SECRET: 'x' }, places, KEY)).toEqual({ PATH: '/bin', HOME: places.home, CODEX_HOME: places.home, METRO_RUNNER_KEY: KEY });
  });

  test('persistent reaches only Astra turns', () => {
    const pick = { ...PICK, model: 'gpt-6.3-astra' };
    const settings = { pick, effort: null };
    expect(choiceParams({ effort: 'persistent', model: null }, settings)).toEqual({ model: pick.model, effort: 'persistent' });
    expect(choiceParams({ effort: 'persistent', model: PICK }, settings)).not.toHaveProperty('effort');
    expect(choiceParams({ effort: null, model: null }, settings)).toEqual({ model: pick.model, effort: 'low' });
  });

  test('the effort maps to Codex levels, and asked sends none', () => {
    expect(choiceParams({ effort: null, model: null }, { pick: PICK, effort: null })).toEqual({ model: 'gpt-x' });
    expect(choiceParams({ effort: 'max', model: PICK }, { pick: PICK, effort: 'low' })).toEqual({ model: 'gpt-x', effort: 'xhigh' });
    expect(choiceParams({ effort: null, model: null }, { pick: PICK, effort: 'medium' })).toEqual({ model: 'gpt-x', effort: 'medium' });
  });
});
