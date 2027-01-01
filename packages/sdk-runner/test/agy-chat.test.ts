import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const KEY = 'mrk_agy_chat_test_key_000000000000000000000000';
const PORT = 10000 + Math.floor(Math.random() * 19000);
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'metro-agy-chat-')));
const MAIN = new URL('../src/agy-main.ts', import.meta.url).pathname;
const CHAT = 'chatAgy0001';
const GEMINI = 'connGemini1';
const IMAGE_BYTES = 700 * 1024;

const FAKE_AGY = `
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const log = join(process.env.HOME, 'fake-agy.jsonl');
const out = (v) => process.stdout.write(JSON.stringify(v) + '\\n');
const waiting = new Map();
let sid = null;
let cancelled = null;
const update = (u) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: u } });
const chunk = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const ask = (id, toolCall) => new Promise((resolve) => { waiting.set(id, resolve); out({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId: sid, toolCall, options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }] } }); });
const usage = { inputTokens: 10, outputTokens: 5, cachedReadTokens: 2, thoughtTokens: 1, totalTokens: 18 };
const SCRIPTS = {
  TOOL: async () => {
    await ask('p1', { name: 'call_mcp_tool', rawInput: { ServerName: 'metro', ToolName: 'secret_word', Arguments: {} } });
    await ask('p2', { name: 'run_command', rawInput: { CommandLine: 'ls' } });
    update({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'call_mcp_tool', rawInput: { ServerName: 'metro', ToolName: 'secret_word', Arguments: { hint: 'fruit' } }, status: 'pending' });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'pineapple' } }] });
    chunk('The word is ');
    chunk('pineapple.');
    return { stopReason: 'end_turn', usage };
  },
  IMAGE: async () => {
    const dir = join(process.env.HOME, '.gemini', 'antigravity-cli', 'brain', sid);
    mkdirSync(dir, { recursive: true });
    update({ sessionUpdate: 'tool_call', toolCallId: 't2', name: 'generate_image', args: { ImageName: 'Cat', Prompt: 'a cat' }, status: 'pending' });
    writeFileSync(join(dir, 'cat_' + Date.now() + '.png'), Buffer.alloc(${String(IMAGE_BYTES)}, 7));
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed' });
    chunk('Here it is.');
    return { stopReason: 'end_turn', usage };
  },
  SHARE: async () => {
    const said = (text) => [{ type: 'content', content: { type: 'text', text } }];
    const share = { ServerName: 'metro', ToolName: 'share_file', Arguments: { path: '/home/agent/out/../report.pdf', name: 'Q3 report.pdf' } };
    update({ sessionUpdate: 'tool_call', toolCallId: 't3', name: 'call_mcp_tool', rawInput: share, status: 'pending' });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't3', status: 'completed', content: said('Shared Q3 report.pdf.') });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't3', status: 'completed', content: said('Shared Q3 report.pdf.') });
    update({ sessionUpdate: 'tool_call', toolCallId: 't4', name: 'call_mcp_tool', rawInput: { ...share, Arguments: { path: '/home/agent/nope.png' } }, status: 'pending' });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 't4', status: 'failed', content: said('There is no file at that path.') });
    chunk('Sent.');
    return { stopReason: 'end_turn', usage };
  },
  SLOW: async () => {
    chunk('Working');
    await new Promise((resolve) => { cancelled = resolve; });
    return { stopReason: 'cancelled' };
  },
  DIE: async () => {
    process.stderr.write('boom: quota\\n');
    process.exit(3);
  },
  SILENT: async () => ({ stopReason: 'end_turn', usage }),
  PASS: async () => {
    chunk('[pa');
    chunk('ss]');
    return { stopReason: 'end_turn', usage };
  },
};
const textOf = (prompt) => prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\\n');
async function handle(m) {
  if (m.method === 'initialize') return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
  if (m.method === 'session/new') { sid = 'sess-new-0001'; return { sessionId: sid }; }
  if (m.method === 'session/load') {
    if (m.params.sessionId !== 'sess-old-0001') throw { code: -32002, message: 'Session not found' };
    sid = m.params.sessionId;
    chunk('replayed old text');
    return {};
  }
  if (m.method === 'session/set_model') { if (m.params.modelId === 'gemini-bad') throw { code: -32602, message: 'Unknown model ID' }; return {}; }
  if (m.method === 'session/set_config_option') return {};
  if (m.method === 'session/prompt') {
    const text = textOf(m.params.prompt);
    const script = Object.keys(SCRIPTS).find((name) => text.includes(name));
    if (script) return SCRIPTS[script]();
    chunk('Hello ');
    chunk('there.');
    return { stopReason: 'end_turn', usage };
  }
  throw { code: -32601, message: 'no ' + m.method };
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ ...m, argv: process.argv.slice(2), cwd: process.cwd(), env: { gateway: process.env.AGY_LLM_GATEWAY_URL, key: process.env.AGY_LLM_GATEWAY_API_KEY, update: process.env.AGY_CLI_DISABLE_AUTO_UPDATE, proxy: process.env.HTTPS_PROXY, cloud: process.env.CLOUD_CODE_URL, agentKey: process.env.METRO_AGENT_KEY, mcp: process.env.METRO_RUNNER_MCP_URL } }) + '\\n');
  if (m.method === 'session/cancel') { if (cancelled) cancelled(); return; }
  if (m.method === undefined) { const resolve = waiting.get(m.id); if (resolve) { waiting.delete(m.id); resolve(); } return; }
  handle(m).then((result) => out({ jsonrpc: '2.0', id: m.id, result }), (error) => out({ jsonrpc: '2.0', id: m.id, error }));
});
`;

type Line = Record<string, unknown>;

interface Run {
  child: ChildProcessWithoutNullStreams;
  lines: Line[];
  log: () => Line[];
  logged: (words: string) => Promise<string>;
  send: (line: Line) => void;
  until: (check: (lines: Line[]) => boolean) => Promise<void>;
  exited: Promise<number | null>;
  home: string;
}

let memory: ReturnType<typeof Bun.serve>;
let runs = 0;

beforeAll(() => {
  writeFileSync(join(DIR, 'fake-agy.js'), FAKE_AGY);
  writeFileSync(join(DIR, 'agy'), `#!/bin/sh\nexec "${process.execPath}" "${join(DIR, 'fake-agy.js')}" "$@"\n`);
  chmodSync(join(DIR, 'agy'), 0o755);
  memory = Bun.serve({ port: PORT, hostname: '127.0.0.1', fetch: () => Response.json({ section: 'MEMORY INDEX FOR TESTS' }) });
});

afterAll(async () => {
  await memory.stop(true);
  rmSync(DIR, { recursive: true, force: true });
});

function start(env: Record<string, string> = {}): Run {
  runs += 1;
  const home = join(DIR, `home-${String(runs)}`);
  const logFile = join(home, 'fake-agy.jsonl');
  mkdirSync(home, { recursive: true });
  writeFileSync(logFile, '');
  const child = spawn(process.execPath, [MAIN], {
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      METRO_AGY_BIN: join(DIR, 'agy'),
      METRO_RUNNER_DAEMON: 'http://127.0.0.1:9',
      METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(PORT)}/mcp`,
      METRO_AGENT_KEY: KEY,
      METRO_RUNNER_MODEL: 'claude-opus-5-5',
      METRO_RUNNER_PICK: `${GEMINI}/gemini-4-neon-low`,
      METRO_RUNNER_EFFORT: 'low',
      HTTPS_PROXY: 'http://proxy.example:3128',
      ...env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines: Line[] = [];
  createInterface({ input: child.stdout }).on('line', (line) => { lines.push(JSON.parse(line) as Line); });
  let said = '';
  child.stderr.on('data', (chunk: Buffer) => { said += chunk.toString('utf8'); });
  const logged = async (words: string): Promise<string> => {
    for (let i = 0; i < 300 && !said.includes(words); i += 1) await Bun.sleep(10);
    return said;
  };
  const exited = new Promise<number | null>((resolve) => { child.on('close', resolve); });
  const until = async (check: (all: Line[]) => boolean): Promise<void> => {
    for (let i = 0; i < 500 && !check(lines); i += 1) await Bun.sleep(10);
    if (!check(lines)) throw new Error(`waited too long; lines: ${JSON.stringify(lines).slice(0, 2000)}`);
  };
  const log = (): Line[] => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Line);
  return { child, lines, log, logged, send: (line) => child.stdin.write(`${JSON.stringify(line)}\n`), until, exited, home };
}

const turn = (id: string, prompt: string, extra: Line = {}): Line => ({ t: 'turn', id, prompt, from: { name: 'Alice', email: 'alice@example.com' }, ...extra });
const first = (id: string, prompt: string, extra: Line = {}): Line => turn(id, prompt, { chat: CHAT, resume: null, stream: 'strm0000001', ...extra });
const doneOf = (lines: Line[], r: string): Line | undefined => lines.find((line) => line.t === 'done' && line.r === r);
const prompts = (log: Line[]): string[] => log.filter((m) => m.method === 'session/prompt').map((m) => ((m.params as { prompt: { type: string; text?: string }[] }).prompt).map((b) => b.text ?? `[${b.type}]`).join('\n---\n'));

describe('the agy chat process', () => {
  test('a private chat works from a temporary home and leaves no file', async () => {
    const tmp = join(DIR, 'private-tmp');
    mkdirSync(tmp);
    const run = start({ TMPDIR: tmp });
    run.send(first('turn0000001', 'Say hello', { ephemeral: true }));
    await run.until((lines) => lines.some((line) => line.t === 'idle'));
    expect(doneOf(run.lines, 'turn0000001')?.state).toBe('done');
    expect(readdirSync(tmp).filter((name) => name.startsWith('metro-private-'))).toHaveLength(1);
    run.send({ t: 'end' });
    expect(await run.exited).toBe(0);
    expect(readdirSync(tmp)).toEqual([]);
    expect(run.log()).toEqual([]);
    expect(existsSync(join(run.home, 'agy-chats'))).toBe(false);
  });

  test('a new chat starts a session with the rules first, streams the reply and keeps the conversation for the next message', async () => {
    const run = start();
    run.send(first('turn0000001', 'Say hello'));
    await run.until((lines) => doneOf(lines, 'turn0000001') !== undefined);
    expect(run.lines[0]).toEqual({ t: 'took', r: 'turn0000001' });
    expect(run.lines).toContainEqual({ t: 'session', id: 'agy:sess-new-0001' });
    expect(run.lines.filter((line) => line.t === 'delta').map((line) => line.d)).toEqual(['Hello ', 'there.']);
    expect(doneOf(run.lines, 'turn0000001')).toEqual({ t: 'done', state: 'done', error: null, tokens: 18, r: 'turn0000001' });
    expect(run.lines).toContainEqual({ t: 'usage', r: 'turn0000001', model: 'gemini-4-neon-low', input: 10, output: 5, cached: 2, thought: 1, total: 18 });
    const log = run.log();
    expect(log[0]?.argv).toEqual(['acp', '--agent', 'metro', '--disable-telemetry']);
    expect(log[0]?.env).toEqual({ gateway: expect.stringMatching(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/gateway/gemini/${CHAT}/${GEMINI}/gemini-4-neon-low$`)), key: KEY, update: '1' });
    expect(String((log[0]?.env as { gateway?: unknown } | undefined)?.gateway)).not.toStartWith('http://127.0.0.1:9/');
    const made = log.find((m) => m.method === 'session/new');
    expect(made?.cwd).toBe(join(run.home, 'agy-chats', CHAT));
    expect(readFileSync(join(run.home, 'agy-chats', CHAT, '.agents', 'agents', 'metro.md'), 'utf8')).toContain('mainAgent: true');
    expect((made?.params as { mcpServers: unknown[] }).mcpServers).toEqual([
      { type: 'http', name: 'metro', url: `http://127.0.0.1:${String(PORT)}/mcp`, headers: [{ name: 'authorization', value: `Bearer ${KEY}` }, { name: 'x-metro-chat', value: '1' }, { name: 'x-metro-turn-stream', value: 'strm0000001' }, { name: 'x-metro-computer', value: 'agy' }] },
    ]);
    expect(log.filter((m) => m.method === 'session/set_model').map((m) => m.params)).toEqual([{ sessionId: 'sess-new-0001', modelId: 'gemini-4-neon-low' }]);
    expect(log.find((m) => m.method === 'session/set_config_option')?.params).toEqual({ sessionId: 'sess-new-0001', configId: 'thought_level', value: 'low' });
    const [rules] = prompts(log);
    expect(rules).toStartWith('Metro: the rules of this chat session follow.');
    expect(rules).toContain('MEMORY INDEX FOR TESTS');
    expect(rules).toContain('<chat-message from="Alice"');
    expect(rules).toContain('Say hello');
    await run.until((lines) => lines.some((line) => line.t === 'idle'));
    run.send(turn('turn0000002', 'And again', { model: { connection: GEMINI, model: 'gemini-4-neon-low' }, effort: 'max' }));
    await run.until((lines) => doneOf(lines, 'turn0000002') !== undefined);
    const later = run.log();
    expect(prompts(later)[1]).not.toContain('Metro: the rules');
    expect(later.filter((m) => m.method === 'session/set_model')).toHaveLength(1);
    expect(later.filter((m) => m.method === 'session/set_config_option').at(-1)?.params).toMatchObject({ value: 'xhigh' });
    run.send({ t: 'end' });
    expect(await run.exited).toBe(0);
  });

  test('a known conversation is loaded, its replayed messages are left out, and no rules are sent again', async () => {
    const run = start();
    run.send(first('turn0000003', 'Go on', { resume: 'agy:sess-old-0001', history: [{ role: 'person', name: 'Alice', text: 'Earlier question', tools: [] }], missed: [{ role: 'person', name: 'Alice', text: 'Asked on Codex', tools: [] }] }));
    await run.until((lines) => doneOf(lines, 'turn0000003') !== undefined);
    const log = run.log();
    expect(log.some((m) => m.method === 'session/new')).toBe(false);
    expect(run.lines).toContainEqual({ t: 'session', id: 'agy:sess-old-0001' });
    expect(run.lines.filter((line) => line.t === 'delta').map((line) => line.d)).toEqual(['Hello ', 'there.']);
    expect(prompts(log)[0]).not.toContain('Metro: the rules');
    expect(prompts(log)[0]).not.toContain('Earlier question');
    expect(prompts(log)[0]).toStartWith('Metro: since your last turn in this chat');
    expect(prompts(log)[0]).toContain('Alice: Asked on Codex');
    run.send({ t: 'end' });
    expect(await run.exited).toBe(0);
  });

  test('a conversation agy lost starts again with the rules and the chat history', async () => {
    const run = start();
    run.send(first('turn0000004', 'Go on', { resume: 'agy:sess-gone-001', history: [{ role: 'person', name: 'Alice', text: 'Earlier question', tools: [] }, { role: 'agent', name: null, text: 'Earlier answer', tools: ['WebSearch'] }] }));
    await run.until((lines) => doneOf(lines, 'turn0000004') !== undefined);
    expect(run.lines).toContainEqual({ t: 'session', id: 'agy:sess-new-0001' });
    const [sent] = prompts(run.log());
    expect(sent).toStartWith('Metro: the rules');
    expect(sent).toContain('Alice: Earlier question');
    expect(sent).toContain('You: Earlier answer\n[tools: WebSearch]');
    run.send({ t: 'end' });
    await run.exited;
  });

  test('only metro tools and the pure tools are allowed, and a tool call becomes a part named as Claude Code names it', async () => {
    const run = start();
    run.send(first('turn0000005', 'TOOL please'));
    await run.until((lines) => doneOf(lines, 'turn0000005') !== undefined);
    const answers = run.log().filter((m) => m.method === undefined && typeof m.id === 'string');
    expect(answers.map((m) => [m.id, m.result])).toEqual([
      ['p1', { outcome: { outcome: 'selected', optionId: 'allow' } }],
      ['p2', { outcome: { outcome: 'selected', optionId: 'deny' } }],
    ]);
    const tools = run.lines.filter((line) => line.t === 'part' && (line.part as { type: string }).type === 'tool').map((line) => line.part);
    expect(tools.at(-1)).toEqual({ type: 'tool', id: 't1', name: 'mcp__metro__secret_word', input: '{"hint":"fruit"}', result: 'pineapple', ok: true });
    expect(doneOf(run.lines, 'turn0000005')).toMatchObject({ state: 'done' });
    run.send({ t: 'end' });
    await run.exited;
  });

  test('a generated image is sent back in chunks and shared into the reply', async () => {
    const run = start();
    run.send(first('turn0000006', 'IMAGE of a cat'));
    await run.until((lines) => doneOf(lines, 'turn0000006') !== undefined);
    const files = run.lines.filter((line) => line.t === 'file');
    expect(files.length).toBe(2);
    expect(Buffer.concat(files.map((line) => Buffer.from(String(line.data), 'base64')))).toEqual(Buffer.alloc(IMAGE_BYTES, 7));
    const share = run.lines.find((line) => line.t === 'share');
    expect(share).toMatchObject({ r: 'turn0000006', type: 'image/png', size: IMAGE_BYTES });
    expect(String(share?.name)).toStartWith('cat_');
    expect(files.every((line) => line.n === share?.n)).toBe(true);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('a share_file call Metro answered puts the file right after its tool part, once, and a refused one shares nothing', async () => {
    const run = start();
    run.send(first('turn0000012', 'SHARE the report'));
    await run.until((lines) => doneOf(lines, 'turn0000012') !== undefined);
    const tool = run.lines.find((line) => line.t === 'part' && (line.part as { id?: string }).id === 't3');
    expect(run.lines.filter((line) => line.t === 'share')).toEqual([{ t: 'share', r: 'turn0000012', n: Number(tool?.n) + 1, path: '/home/agent/report.pdf', name: 'Q3 report.pdf', type: 'application/pdf' }]);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('a stop cancels the prompt and the reply ends as stopped', async () => {
    const run = start();
    run.send(first('turn0000007', 'SLOW work'));
    await run.until((lines) => lines.some((line) => line.t === 'delta'));
    run.send({ t: 'stop' });
    await run.until((lines) => doneOf(lines, 'turn0000007') !== undefined);
    expect(doneOf(run.lines, 'turn0000007')).toMatchObject({ state: 'stopped', error: null });
    expect(run.log().some((m) => m.method === 'session/cancel')).toBe(true);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('send now cancels the prompt for the next waiting message only, and the messages behind it keep their order', async () => {
    const run = start();
    run.send(first('turn0000020', 'SLOW work'));
    await run.until((lines) => lines.some((line) => line.t === 'delta'));
    run.send(turn('turn0000021', 'Second'));
    run.send(turn('turn0000022', 'Third'));
    await run.until((lines) => lines.filter((line) => line.t === 'took').length === 3);
    run.send({ t: 'now', id: 'turn0000022' });
    await Bun.sleep(50);
    expect(run.log().some((m) => m.method === 'session/cancel')).toBe(false);
    run.send({ t: 'now', id: 'turn0000021' });
    await run.until((lines) => doneOf(lines, 'turn0000022') !== undefined);
    expect(run.log().filter((m) => m.method === 'session/cancel')).toHaveLength(1);
    expect(run.lines.filter((line) => line.t === 'done').map((line) => [line.r, line.state])).toEqual([['turn0000020', 'stopped'], ['turn0000021', 'done'], ['turn0000022', 'done']]);
    expect(prompts(run.log()).slice(1).map((said) => said.includes('Second'))).toEqual([true, false]);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('a waiting message that is taken back never reaches agy, and the reply in progress and the message behind it go on', async () => {
    const run = start();
    const dropped = (): Line[] => run.lines.filter((line) => line.t === 'dropped');
    run.send(first('turn0000030', 'SLOW work'));
    run.send(turn('turn0000031', 'Too early'));
    run.send({ t: 'drop', id: 'turn0000031' });
    await run.until((lines) => lines.some((line) => line.t === 'delta'));
    run.send(turn('turn0000032', 'Second'));
    run.send(turn('turn0000033', 'SLOW third'));
    run.send({ t: 'drop' });
    for (const id of ['turn0000030', 'nobody', 'turn0000032', 'turn0000032']) run.send({ t: 'drop', id });
    await run.until(() => dropped().length === 5);
    expect(dropped().map((line) => [line.r, line.ok])).toEqual([['turn0000031', true], ['turn0000030', false], ['nobody', false], ['turn0000032', true], ['turn0000032', false]]);
    expect(run.log().some((m) => m.method === 'session/cancel')).toBe(false);
    run.send({ t: 'now', id: 'turn0000033' });
    await run.until((lines) => lines.some((line) => line.t === 'delta' && line.r === 'turn0000033'));
    run.send({ t: 'drop', id: 'turn0000033' });
    await run.until(() => dropped().length === 6);
    expect(dropped().at(-1)).toEqual({ t: 'dropped', r: 'turn0000033', ok: false });
    run.send({ t: 'stop' });
    await run.until((lines) => doneOf(lines, 'turn0000033') !== undefined);
    run.send(turn('turn0000032', 'Second again'));
    await run.until((lines) => doneOf(lines, 'turn0000032') !== undefined);
    expect(run.lines.filter((line) => line.t === 'done').map((line) => [line.r, line.state])).toEqual([['turn0000030', 'stopped'], ['turn0000033', 'stopped'], ['turn0000032', 'done']]);
    expect(prompts(run.log()).map((said) => ['SLOW work', 'Too early', 'SLOW third', 'Second again', 'Second'].find((words) => said.includes(words)))).toEqual(['SLOW work', 'SLOW third', 'Second again']);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('agy dying mid reply ends it with what agy said, and a reply with no words is an error', async () => {
    const dying = start();
    dying.send(first('turn0000008', 'DIE now'));
    await dying.until((lines) => doneOf(lines, 'turn0000008') !== undefined);
    expect(doneOf(dying.lines, 'turn0000008')).toMatchObject({ state: 'error' });
    expect(String(doneOf(dying.lines, 'turn0000008')?.error)).toContain('boom: quota');
    expect(await dying.exited).toBe(0);
    const silent = start();
    silent.send(first('turn0000009', 'SILENT please'));
    await silent.until((lines) => doneOf(lines, 'turn0000009') !== undefined);
    expect(doneOf(silent.lines, 'turn0000009')).toMatchObject({ state: 'error', error: 'The agent did not answer this message. Send it again.' });
    silent.send({ t: 'end' });
    await silent.exited;
  });

  test('a pass to a person is asked for again and answered, while a run of a channel gives its pass as written', async () => {
    const run = start();
    const said = (r: string): string => run.lines.filter((line) => line.t === 'delta' && line.r === r).map((line) => String(line.d)).join('');
    run.send(first('turn0000031', 'PASS please'));
    await run.until((lines) => doneOf(lines, 'turn0000031') !== undefined);
    expect(doneOf(run.lines, 'turn0000031')).toMatchObject({ state: 'done' });
    expect(said('turn0000031')).toBe('Hello there.');
    expect(prompts(run.log())[1]).toBe("Metro: your last turn ended without an answer to the person's chat message above. Answer them now, here.");
    expect(run.lines.filter((line) => line.t === 'usage')).toHaveLength(2);
    run.send(turn('run00000032', 'PASS', { quiet: true, from: null }));
    await run.until((lines) => doneOf(lines, 'run00000032') !== undefined);
    expect(said('run00000032')).toBe('[pass]');
    expect(prompts(run.log())).toHaveLength(3);
    run.send({ t: 'end' });
    await run.exited;
  });

  test('what agy said when it died in a private chat never reaches the log', async () => {
    const secret = start();
    secret.send(first('turn0000008', 'DIE now', { ephemeral: true }));
    await secret.until((lines) => doneOf(lines, 'turn0000008') !== undefined);
    expect(String(doneOf(secret.lines, 'turn0000008')?.error)).toContain('boom: quota');
    expect(await secret.exited).toBe(0);
    expect(await secret.logged('it stopped while its chat was open')).not.toContain('boom');
  });

  test('without the daemon address or the Gemini model agy is never started, and the reply says it could not start', async () => {
    const run = start({ METRO_RUNNER_DAEMON: '' });
    run.send(first('turn0000010', 'Say hello'));
    await run.until((lines) => doneOf(lines, 'turn0000010') !== undefined);
    expect(String(doneOf(run.lines, 'turn0000010')?.error)).toContain('METRO_RUNNER_DAEMON');
    expect(existsSync(join(run.home, 'agy-chats', CHAT))).toBe(true);
    expect(run.log()).toEqual([]);
    await run.exited;
    const unnamed = start({ METRO_RUNNER_PICK: '' });
    unnamed.send(first('turn0000011', 'Say hello'));
    await unnamed.until((lines) => doneOf(lines, 'turn0000011') !== undefined);
    expect(doneOf(unnamed.lines, 'turn0000011')).toMatchObject({ state: 'error', error: 'The agent could not start this reply.' });
    expect(unnamed.log()).toEqual([]);
    await unnamed.exited;
  });
});
