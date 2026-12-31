import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMemoryUpstream } from './memory-upstream.ts';
import { stream } from './scripted-upstream.ts';

const RUNS = Number(process.argv[2] ?? 5);
const MODE = process.env.PROBE_MODE === 'entry' ? 'entry' : 'cli';
const GAP_MS = Number(process.env.PROBE_GAP_MS ?? 9_000);
const LIMIT_MS = 120_000;
const PORT = 21000 + Math.floor(Math.random() * 4000);
const REPO = fileURLToPath(new URL('../..', import.meta.url));
const CLI = join(REPO, 'packages/cli/dist/cli.js');
const ENTRY = join(REPO, 'packages/sdk-runner/src/chat-main.ts');
const ROOT = mkdtempSync(join(tmpdir(), 'metro-chat-follow-up-'));
const AGENTS = join(ROOT, 'agents');
const HOME = join(ROOT, 'home');
const STORE = process.env.PROBE_STORE ?? join(ROOT, 'store');
mkdirSync(AGENTS, { recursive: true });
mkdirSync(join(HOME, '.claude'), { recursive: true });
process.env.METRO_AGENTS_DIR = AGENTS;
process.env.METRO_LOG_LEVEL ??= 'error';

let offset = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + offset;
const { createMetroMcp } = await import('../../apps/daemon/src/mcp/index.ts');
const { setKeyMap } = await import('../../apps/daemon/src/agents/keys.ts');
const { setSoleAgent } = await import('../../apps/daemon/src/agents/load.ts');
const { refreshConnectorTools } = await import('../../apps/daemon/src/mcp-server/connector-tools.ts');
const { noteChatCall } = await import('../../apps/daemon/src/mcp-server/chat-askers.ts');
const { handleMemoryEndpoint } = await import('../../apps/daemon/src/mcp/memory-endpoint.ts');
const { ChatTurns } = await import('../../apps/daemon/src/chat/turns.ts');

const AGENT = 'agent000001';
const KEY = `mk_${randomUUID()}`;
const ASKER = { name: 'Probe', email: 'probe@example.com' };
writeFileSync(join(AGENTS, 'agent.json'), JSON.stringify({ version: 1, id: AGENT, key: KEY, stations: [] }));
writeFileSync(join(AGENTS, 'claude-setup.json'), JSON.stringify({ permissionMode: 'bypass' }));
setKeyMap([{ key: KEY, agentId: AGENT }]);
setSoleAgent({ id: AGENT, name: 'Probe' });
const memory = await startMemoryUpstream(PORT + 2, { 'MEMORY.md': '# Memory index\n' }, () => 0);
process.env.METRO_MCP_SERVER_URL = memory.url;
writeFileSync(join(AGENTS, 'mcp-token'), `mcp_${'h'.repeat(43)}\n`);
const mcp = await createMetroMcp();
await refreshConnectorTools();

const firstSeen = new Map<string, number>();
const TOOL = process.env.PROBE_TOOL === '1';
const SKIP_MS = Number(process.env.PROBE_SKIP_MS ?? 0);
const toolAnswered = new Map<string, boolean>();
let asking = '';
const MEMORY_CALL = [{ type: 'tool_use' as const, name: 'mcp__metro__memory', input: { command: 'view', path: '/memories/MEMORY.md' } }];

function blocksFor(last: string, marks: string[]): Parameters<typeof stream>[2] {
  if (!TOOL) return [{ type: 'text', text: 'ok' }];
  if (last.includes('tool_result') && asking !== '') {
    toolAnswered.set(asking, last.includes('Memory index') && !last.includes('"is_error":true'));
    asking = '';
    return [{ type: 'text', text: 'ok' }];
  }
  const mark = marks[0];
  if (mark === undefined || toolAnswered.has(mark)) return [{ type: 'text', text: 'ok' }];
  asking = mark;
  return MEMORY_CALL;
}

function lastUser(body: Record<string, unknown>): string {
  const messages: unknown[] = Array.isArray(body.messages) ? body.messages : [];
  return JSON.stringify(messages.findLast((m) => typeof m === 'object' && m !== null && (m as { role?: unknown }).role === 'user') ?? '');
}

function model(req: IncomingMessage, res: ServerResponse, raw: Buffer): void {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const body = JSON.parse(raw.length === 0 ? '{}' : raw.toString('utf8')) as Record<string, unknown>;
  const name = typeof body.model === 'string' ? body.model : 'model';
  if (path.endsWith('/count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 100 }));
    return;
  }
  if (!path.endsWith('/messages')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [], has_more: false }));
    return;
  }
  const last = lastUser(body);
  const marks = last.match(/PROBE-[0-9]+-[0-9]/g) ?? [];
  for (const mark of marks) if (!firstSeen.has(mark)) firstSeen.set(mark, Date.now());
  if (body.stream === true) stream(res, name, blocksFor(last, marks));
  else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_quiet', type: 'message', role: 'assistant', model: name, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } }));
}

const http = createServer((req, res) => {
  const url = req.url ?? '';
  if (url.startsWith('/api/mode')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ mode: 'local', owner: null, version: 'probe' }));
    return;
  }
  if (url.startsWith('/mcp/sessions/stage')) {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }).end('{}'); });
    return;
  }
  if (!url.startsWith('/gateway/')) {
    if (handleMemoryEndpoint(req, res)) return;
    mcp.httpHandler(req, res).catch(() => undefined);
    return;
  }
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => { model(req, res, Buffer.concat(chunks)); });
});
await new Promise<void>((done) => http.listen(PORT, '127.0.0.1', () => done()));

const DROP = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CONFIG_DIR|ANTHROPIC_.*|METRO_.*|ENABLE_TOOL_SEARCH|HOME)$/;
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !DROP.test(name)));
const base: NodeJS.ProcessEnv = { ...inherited, HOME, CLAUDE_CONFIG_DIR: join(HOME, '.claude'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1', METRO_LOG_LEVEL: 'error' };
const cliEnv: NodeJS.ProcessEnv = { ...base, METRO_AGENTS_DIR: AGENTS, METRO_RUNNER_STORE: STORE, METRO_WEBHOOK_PORT: String(PORT) };
const entryEnv: NodeJS.ProcessEnv = {
  ...base,
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(PORT)}/gateway`,
  ANTHROPIC_API_KEY: 'standin',
  ENABLE_TOOL_SEARCH: 'true',
  METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(PORT)}/mcp`,
  METRO_AGENT_KEY: KEY,
  METRO_RUNNER_PERMISSION_MODE: 'bypass',
};

const children: ChildProcessWithoutNullStreams[] = [];

function spawnChat(): ChildProcessWithoutNullStreams {
  const child = MODE === 'cli'
    ? spawn(process.env.PROBE_NODE ?? 'node', [CLI, 'chat'], { cwd: HOME, env: cliEnv, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(process.execPath, [ENTRY], { cwd: HOME, env: entryEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk: Buffer) => {
    for (const text of chunk.toString('utf8').split('\n')) {
      if (!text.includes('"t":"call"')) continue;
      const line = JSON.parse(text) as { id?: unknown };
      if (typeof line.id === 'string') noteChatCall(line.id, [ASKER.email]);
    }
  });
  children.push(child);
  return child;
}

function kill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    return;
  }
}

const sessions = new Map<string, string>();
const turns = new ChatTurns({
  spawn: spawnChat,
  signal: (child, pids, signal) => {
    if (pids?.group !== null && pids?.group !== undefined && signal === 'SIGKILL') kill(-pids.group, signal);
    kill(pids?.pid ?? child.pid ?? 0, signal);
  },
  sessions: { load: () => Promise.resolve(), resumeOf: (chat) => sessions.get(chat) ?? null, keep: (chat, session) => { sessions.set(chat, session); } },
  post: () => Promise.resolve(),
  followUp: () => Promise.resolve(),
  now: () => Date.now(),
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = LIMIT_MS): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) return false;
    await pause(10);
  }
  return true;
}

function treeRss(pid: number | undefined): number {
  if (pid === undefined) return 0;
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n').map((row) => row.trim().split(/\s+/).map(Number));
  const tree = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [child = 0, parent = 0] of rows) if (tree.has(parent) && !tree.has(child)) { tree.add(child); grew = true; }
  }
  return Math.round(rows.filter(([one = 0]) => tree.has(one)).reduce((sum, [, , rss = 0]) => sum + rss, 0) / 1024);
}

interface Message {
  firstRequestMs: number | null;
  doneMs: number | null;
  state: string | null;
  toolAnswered?: boolean;
}

async function message(chat: string, id: string, mark: string): Promise<Message> {
  const sent = Date.now();
  turns.start({ id, chat, author: 'user_probe', prompt: `${mark}: hello`, from: ASKER });
  const turn = turns.find(id);
  const ended = await until(() => turn?.done === true);
  const seen = firstSeen.get(mark);
  const tool = toolAnswered.get(mark);
  return { firstRequestMs: seen === undefined ? null : seen - sent, doneMs: ended ? Date.now() - sent : null, state: turn?.reply().state ?? null, ...(tool === undefined ? {} : { toolAnswered: tool }) };
}

const rows: { first: Message; followUp: Message; processes: number; keptRssMb: number }[] = [];
for (let run = 1; run <= RUNS; run += 1) {
  const chat = `chatprobe${String(run).padStart(2, '0')}`;
  const before = children.length;
  const first = await message(chat, `msgprobe${String(run).padStart(2, '0')}a`, `PROBE-${String(run)}-1`);
  await pause(GAP_MS);
  const alive = children.slice(before).find((child) => child.exitCode === null && child.signalCode === null);
  const keptRssMb = treeRss(alive?.pid);
  offset += SKIP_MS;
  const followUp = await message(chat, `msgprobe${String(run).padStart(2, '0')}b`, `PROBE-${String(run)}-2`);
  const row = { first, followUp, processes: children.length - before, keptRssMb };
  rows.push(row);
  process.stdout.write(`${JSON.stringify({ run, ...row })}\n`);
  await turns.closeAll('probe done', 30_000);
}

type Row = (typeof rows)[number];
const counted = rows.slice(1);
function timed(pick: (row: Row) => number | null): { median: number | null; min: number | null; max: number | null } {
  const values = counted.map(pick).filter((value): value is number => value !== null).sort((a, b) => a - b);
  return { median: values[Math.floor(values.length / 2)] ?? null, min: values[0] ?? null, max: values.at(-1) ?? null };
}
process.stdout.write(`${JSON.stringify({ mode: MODE, runs: RUNS, counted: counted.length, gapMs: GAP_MS, firstRequestMs: timed((row) => row.first.firstRequestMs), followUpRequestMs: timed((row) => row.followUp.firstRequestMs), followUpDoneMs: timed((row) => row.followUp.doneMs), keptRssMb: timed((row) => (row.keptRssMb > 0 ? row.keptRssMb : null)) })}\n`);
http.close();
memory.close();
process.exit(0);
