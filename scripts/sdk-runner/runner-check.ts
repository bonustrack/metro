import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CHAT_MCP_HEADER, COMPUTER_MCP_HEADER } from '../../packages/core/src/chat.ts';
import { RUNNER_PORT } from '../../packages/core/src/runner-link.ts';
import { RunnerSpawner } from '../../apps/daemon/src/chat/runner-spawner.ts';
import { TranscriptSink } from '../../apps/daemon/src/chat/transcripts.ts';
import { appendHomeAt } from '../../apps/daemon/src/agent-user/home-append.ts';
import { MetroLink } from '../../packages/sdk-runner/src/link.ts';

process.env.METRO_LOG_LEVEL ??= 'error';

const CALLS = Number(process.env.RUNNER_CHECK_CALLS ?? 200);
const TURN_MS = 5 * 60_000;
const PROMPT = process.env.RUNNER_CHECK_PROMPT ?? 'Answer with the single word: ready.';
const READ_PATH = process.env.RUNNER_CHECK_FILE ?? '/etc/hostname';
const DAEMON = (process.env.METRO_RUNNER_DAEMON ?? 'http://127.0.0.1:8420').replace(/\/+$/, '');

function keyFile(): string {
  const given = process.env.METRO_RUNNER_KEY_FILE;
  if (given !== undefined && given !== '') return given;
  const agents = process.env.METRO_AGENTS_DIR ?? join(process.env.METRO_STATE_DIR ?? join(homedir(), '.metro'), 'agents');
  return existsSync(join(agents, 'runner-key')) ? join(agents, 'runner-key') : '/etc/metro-runner/key';
}

const KEY = readFileSync(keyFile(), 'utf8').trim();
const TRANSCRIPTS = mkdtempSync(join(tmpdir(), 'metro-runner-check-'));

function urlFile(): string {
  const given = process.env.METRO_RUNNER_URL_FILE;
  if (given !== undefined && given !== '') return given;
  if (existsSync('/etc/metro-runner-url')) return '/etc/metro-runner-url';
  const local = join(TRANSCRIPTS, 'runner-url');
  writeFileSync(local, `http://127.0.0.1:${String(RUNNER_PORT)}\n`);
  return local;
}

function spawner(): RunnerSpawner {
  return new RunnerSpawner({
    key: () => KEY,
    setup: () => ({ model: process.env.RUNNER_CHECK_MODEL ?? null, models: [], mode: 'auto', prompt: null }),
    sink: new TranscriptSink(() => join(TRANSCRIPTS, 'project'), (path, offset, bytes) => appendHomeAt(path, offset, bytes, null)),
    urlFile: urlFile(),
    ahead: false,
  });
}

interface TurnTimes {
  connectMs: number | null;
  firstDeltaMs: number | null;
  totalMs: number | null;
  state: string | null;
  transcriptBytes: number;
  stderr: string;
}

async function chatTurn(): Promise<TurnTimes> {
  const started = performance.now();
  const child = spawner().spawn();
  const times: TurnTimes = { connectMs: null, firstDeltaMs: null, totalMs: null, state: null, transcriptBytes: 0, stderr: '' };
  child.stderr.on('data', (chunk: Buffer) => { times.stderr = (times.stderr + chunk.toString('utf8')).slice(-2000); });
  const exited = new Promise<void>((resolve) => {
    child.on('exit', () => { resolve(); });
    child.on('error', () => { resolve(); });
  });
  const opened = child.opened.then((ok) => { if (ok) times.connectMs = performance.now() - started; });
  child.stdin.write(`${JSON.stringify({ t: 'turn', id: `check-${randomUUID().slice(0, 8)}`, prompt: PROMPT, from: { name: 'Runner check', email: null } })}\n`);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const done = new Promise<void>((resolve) => {
    lines.on('line', (line) => {
      const value = JSON.parse(line) as { t?: unknown; state?: unknown };
      if ((value.t === 'delta' || value.t === 'part') && times.firstDeltaMs === null) times.firstDeltaMs = performance.now() - started;
      if (value.t !== 'done') return;
      times.totalMs = performance.now() - started;
      times.state = typeof value.state === 'string' ? value.state : null;
      resolve();
    });
    lines.on('close', () => { resolve(); });
  });
  await Promise.race([done, exited, Bun.sleep(TURN_MS)]);
  child.stdin.write(`${JSON.stringify({ t: 'end' })}\n`);
  child.stdin.end();
  await Promise.race([Promise.all([opened, exited]), Bun.sleep(30_000)]);
  const copy = join(TRANSCRIPTS, 'project');
  times.transcriptBytes = existsSync(copy) ? [...new Bun.Glob('**/*').scanSync({ cwd: copy })].reduce((sum, name) => sum + Bun.file(join(copy, name)).size, 0) : 0;
  return times;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? 0);
}

async function timed(link: MetroLink, name: string, args: Record<string, unknown>): Promise<{ p50: number | null; p95: number | null; failed: number }> {
  const times: number[] = [];
  let failed = 0;
  for (let n = 0; n < CALLS; n += 1) {
    const at = performance.now();
    try {
      const result = await link.callTool({ name, arguments: args }, AbortSignal.timeout(60_000));
      if (result.isError === true) failed += 1;
    } catch {
      failed += 1;
    }
    times.push(performance.now() - at);
  }
  times.sort((a, b) => a - b);
  return { p50: percentile(times, 0.5), p95: percentile(times, 0.95), failed };
}

async function computerCalls(): Promise<Record<string, unknown>> {
  const link = await MetroLink.open(`${DAEMON}/mcp`, KEY, {
    channel: () => undefined,
    model: () => undefined,
    toolsChanged: () => undefined,
    lost: () => undefined,
  }, { name: 'metro-chat', headers: { [CHAT_MCP_HEADER]: '1', [COMPUTER_MCP_HEADER]: 'base' } });
  try {
    return { readFile: await timed(link, 'read_file', { path: READ_PATH }), bashTrue: await timed(link, 'bash', { command: 'true' }) };
  } finally {
    await link.close();
  }
}

try {
  const turn = await chatTurn();
  const ms = (value: number | null): number | null => (value === null ? null : Math.round(value));
  process.stdout.write(`${JSON.stringify({ turn: { connectMs: ms(turn.connectMs), firstDeltaMs: ms(turn.firstDeltaMs), totalMs: ms(turn.totalMs), state: turn.state, transcriptBytes: turn.transcriptBytes }, ...(turn.state === null ? { stderr: turn.stderr } : {}) })}\n`);
  process.stdout.write(`${JSON.stringify({ daemon: DAEMON, calls: CALLS, ...(await computerCalls()) })}\n`);
} finally {
  rmSync(TRANSCRIPTS, { recursive: true, force: true });
}
process.exit(0);
