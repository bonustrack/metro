import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMemoryUpstream } from './memory-upstream.ts';
import { stream, type Block } from './scripted-upstream.ts';

const ENTRY = resolve(process.argv[2] ?? fileURLToPath(new URL('../../packages/sdk-runner/src/chat-main.ts', import.meta.url)));
const RUNS = Number(process.argv[3] ?? 6);
const PORT = 21000 + Math.floor(Math.random() * 4000);
const MARK = 'PROBE-FIRST-MESSAGE';
const ASKER = 'probe@example.com';
const LIMIT_MS = 60_000;
const ROOT = mkdtempSync(join(tmpdir(), 'metro-chat-first-call-'));
const AGENTS = join(ROOT, 'agents');
mkdirSync(AGENTS, { recursive: true });
process.env.METRO_AGENTS_DIR = AGENTS;
process.env.METRO_LOG_LEVEL ??= 'error';

const { createMetroMcp } = await import('../../apps/daemon/src/mcp/index.ts');
const { setKeyMap } = await import('../../apps/daemon/src/agents/keys.ts');
const { setSoleAgent } = await import('../../apps/daemon/src/agents/load.ts');
const { refreshConnectorTools } = await import('../../apps/daemon/src/mcp-server/connector-tools.ts');
const { noteChatCall } = await import('../../apps/daemon/src/mcp-server/chat-askers.ts');
const { handleMemoryEndpoint } = await import('../../apps/daemon/src/mcp/memory-endpoint.ts');
const { CHAT_MCP_INSTRUCTIONS, MCP_INSTRUCTIONS } = await import('../../apps/daemon/src/mcp/instructions.ts');

const AGENT = 'agent000001';
const KEY = `mk_${randomUUID()}`;
setKeyMap([{ key: KEY, agentId: AGENT }]);
setSoleAgent({ id: AGENT, name: 'Probe' });
const memory = await startMemoryUpstream(PORT + 2, { 'MEMORY.md': '# Memory index\n' }, () => 0);
process.env.METRO_MCP_SERVER_URL = memory.url;
writeFileSync(join(AGENTS, 'mcp-token'), `mcp_${'h'.repeat(43)}\n`);
const mcp = await createMetroMcp();
await refreshConnectorTools();

interface First {
  at: number;
  tools: string[];
  definitions: string;
  deferred: string[];
  instructions: 'system' | 'messages' | 'none';
  runnerInstructions: boolean;
  earlier: number;
}

interface Run {
  first: First | null;
  answered: boolean;
  called: boolean;
  asks: number;
}

const MEMORY_CALL: Block[] = [{ type: 'tool_use', name: 'mcp__metro__memory', input: { command: 'view', path: '/memories/MEMORY.md' } }];
let started = 0;
let run: Run = { first: null, answered: false, called: false, asks: 0 };

const json = (value: unknown): string => JSON.stringify(value ?? '');

function plain(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(plain).join('\n');
  if (typeof value === 'object' && value !== null) return Object.values(value).map(plain).join('\n');
  return '';
}

const named = (tool: unknown): tool is { name: string } => typeof tool === 'object' && tool !== null && typeof (tool as { name?: unknown }).name === 'string';

function firstOf(body: Record<string, unknown>, earlier: number): First {
  const metro = (Array.isArray(body.tools) ? body.tools.filter(named) : []).filter((tool) => tool.name.startsWith('mcp__metro__')).sort((a, b) => a.name.localeCompare(b.name));
  const system = plain(body.system);
  const messages = plain(body.messages);
  const instructions = system.includes(CHAT_MCP_INSTRUCTIONS) ? 'system' : messages.includes(CHAT_MCP_INSTRUCTIONS) ? 'messages' : 'none';
  return {
    at: Date.now() - started,
    tools: metro.map((tool) => tool.name),
    definitions: createHash('sha256').update(JSON.stringify(metro)).digest('hex').slice(0, 12),
    deferred: [...new Set([...json(body.messages).matchAll(/mcp__metro__[a-z_]+/g)].map((m) => m[0]))].sort(),
    instructions,
    runnerInstructions: `${system}\n${messages}`.includes(MCP_INSTRUCTIONS),
    earlier,
  };
}

let earlier = 0;

function answer(body: Record<string, unknown>): Block[] {
  const messages = json(body.messages);
  if (!messages.includes(MARK)) {
    earlier += run.first === null ? 1 : 0;
    return [{ type: 'text', text: 'ok' }];
  }
  if (run.first === null) {
    run.first = firstOf(body, earlier);
    return MEMORY_CALL;
  }
  if (messages.includes('tool_result')) run.answered = messages.includes('Memory index') && !messages.includes('"is_error":true');
  return [{ type: 'text', text: 'ok' }];
}

function model(req: IncomingMessage, res: ServerResponse, raw: Buffer): void {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const body = JSON.parse(raw.length === 0 ? '{}' : raw.toString('utf8')) as Record<string, unknown>;
  const name = typeof body.model === 'string' ? body.model : 'model';
  if (path.endsWith('/count_tokens')) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 100 }));
  else if (!path.endsWith('/messages')) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [], has_more: false }));
  else if (body.stream === true) stream(res, name, answer(body));
  else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_quiet', type: 'message', role: 'assistant', model: name, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } }));
}

const MCP_DELAY_MS = Number(process.env.PROBE_MCP_DELAY_MS ?? 0);

const http = createServer((req, res) => {
  if (!(req.url ?? '').startsWith('/model/')) {
    if (handleMemoryEndpoint(req, res)) return;
    setTimeout(() => { mcp.httpHandler(req, res).catch(() => undefined); }, req.method === 'POST' ? MCP_DELAY_MS : 0);
    return;
  }
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => { model(req, res, Buffer.concat(chunks)); });
});
await new Promise<void>((done) => http.listen(PORT, '127.0.0.1', () => done()));

const DROP = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CONFIG_DIR|ANTHROPIC_.*|METRO_.*|ENABLE_TOOL_SEARCH)$/;
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !DROP.test(name)));
const waitEnv = process.env.PROBE_WAIT_MS === undefined ? {} : { CLAUDE_CODE_MCP_STARTUP_WAIT_MS: process.env.PROBE_WAIT_MS };

function envFor(home: string): NodeJS.ProcessEnv {
  return {
    ...inherited,
    ...waitEnv,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(PORT)}/model`,
    ANTHROPIC_API_KEY: 'standin',
    ENABLE_TOOL_SEARCH: 'true',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(PORT)}/mcp`,
    METRO_AGENT_KEY: KEY,
    METRO_RUNNER_MODEL: 'claude-sonnet-5-5',
    METRO_RUNNER_PERMISSION_MODE: process.env.PROBE_PERMISSION_MODE ?? 'bypass',
    METRO_LOG_LEVEL: 'error',
  };
}

function lineOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function once(index: number): Promise<Run> {
  const home = join(ROOT, `home-${String(index)}`);
  mkdirSync(join(home, 'work'), { recursive: true });
  run = { first: null, answered: false, called: false, asks: 0 };
  earlier = 0;
  const calls = memory.calls.length;
  started = Date.now();
  const child = spawn(process.execPath, [ENTRY], { cwd: join(home, 'work'), env: envFor(home), stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.write(`${JSON.stringify({ t: 'turn', id: 'm1', chat: 'chatAAAAAAA', prompt: `${MARK}: hello`, from: { name: 'Probe', email: ASKER }, resume: null })}\n`);
  let buffered = '';
  const done = new Promise<void>((settle) => {
    const limit = setTimeout(settle, LIMIT_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('utf8');
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines.map(lineOf)) {
        if (line?.t === 'call' && typeof line.id === 'string') noteChatCall(line.id, [ASKER]);
        if (line?.t === 'ask') run.asks += 1;
        if (line?.t === 'done') {
          clearTimeout(limit);
          settle();
        }
      }
    });
  });
  await done;
  const call = memory.calls.slice(calls).find((row) => row.command === 'view');
  run.called = call !== undefined && call.thread === 'chat' && json(call.chat).includes(ASKER);
  child.stdin.end();
  await new Promise<void>((exited) => {
    const kill = setTimeout(() => { child.kill('SIGKILL'); }, 15_000);
    child.on('exit', () => { clearTimeout(kill); exited(); });
  });
  return run;
}

const complete = (row: Run): boolean => row.first !== null && row.first.tools.length > 0 && row.first.deferred.length > 0 && row.first.instructions !== 'none' && !row.first.runnerInstructions && row.answered && row.called;

const rows: Run[] = [];
for (let index = 1; index <= RUNS; index += 1) {
  const row = await once(index);
  rows.push(row);
  const first = row.first;
  process.stdout.write(`${JSON.stringify(first === null ? { run: index, first: 'none' } : { run: index, firstRequestMs: first.at, metroTools: first.tools.length, deferredMetroTools: first.deferred.length, definitions: first.definitions, instructions: first.instructions, runnerInstructions: first.runnerInstructions, earlierRequests: first.earlier, toolCallAnswered: row.answered, toolCallMarked: row.called, permissionAsks: row.asks })}\n`);
}
const times = rows.flatMap((row) => (row.first === null ? [] : [row.first.at])).sort((a, b) => a - b);
const sample = rows.find((row) => row.first !== null)?.first;
process.stdout.write(`${JSON.stringify({ entry: ENTRY, wait: process.env.PROBE_WAIT_MS ?? 'default', runs: RUNS, complete: rows.filter(complete).length, firstRequestMs: { min: times[0], median: times[Math.floor(times.length / 2)], max: times.at(-1) }, tools: sample?.tools, deferred: sample?.deferred })}\n`);
http.close();
memory.close();
process.exit(rows.every(complete) ? 0 : 1);
