import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { readAgentFiles } from '../../apps/daemon/src/chat/runner-agent-files.ts';
import { RunnerSpawner } from '../../apps/daemon/src/chat/runner-spawner.ts';
import { TranscriptSink } from '../../apps/daemon/src/chat/transcripts.ts';
import type { ChatChild, ChatPids } from '../../apps/daemon/src/chat/process.ts';
import { appendHomeAt } from '../../apps/daemon/src/agent-user/home-append.ts';
import { agentUser, asAgent, SH } from '../../apps/daemon/src/agent-user/user.ts';
import { signalChatTurn, spawnChatTurn } from '../../apps/daemon/src/claude/chat-process.ts';
import { currentModel, permissionMode, routeModels, systemPrompt } from '../../packages/cli/src/route.ts';
import { newScratch, SCRATCH, scratchScript, tasks, type Scratch, type Task, type ToolUse } from './chat-compare-tasks.ts';

process.env.METRO_LOG_LEVEL ??= 'error';

type Side = 'box' | 'runner';

const TURN_MS = 6 * 60_000;
const RUNS = Number(process.env.COMPARE_RUNS ?? 3);
const SHOW = process.env.COMPARE_SHOW === '1';
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MACHINE = new Set(['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch', 'NotebookEdit', 'bash', 'bash_output', 'bash_kill', 'read_file', 'write_file', 'edit_file', 'glob', 'grep', 'web_fetch']);
const AGENTS = process.env.METRO_AGENTS_DIR ?? join(process.env.METRO_STATE_DIR ?? join(homedir(), '.metro'), 'agents');
const KEY = readFileSync(existsSync(join(AGENTS, 'runner-key')) ? join(AGENTS, 'runner-key') : '/etc/metro-runner/key', 'utf8').trim();
const URL_FILE = process.env.METRO_RUNNER_URL_FILE ?? '/etc/metro-runner-url';
const WORK = mkdtempSync(join(tmpdir(), 'metro-chat-compare-'));
const HOME = agentUser()?.home ?? '';

function asAgentRun(script: string): string {
  const [bin, args] = asAgent(SH, ['-c', script]);
  const done = spawnSync(bin, args, { cwd: '/', timeout: 60_000, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`a step as the agent failed (exit ${String(done.status)})`);
  return done.stdout;
}

function agentView(): string {
  const view = join(WORK, 'view');
  mkdirSync(view);
  for (const name of ['model.json', 'claude-setup.json', 'system-prompt.md']) {
    const text = asAgentRun(`cat ${HOME}/.metro/agents/${name} 2>/dev/null || true`);
    if (text !== '') writeFileSync(join(view, name), text);
  }
  return view;
}

function pickOf(view: string): { connection: string; model: string } {
  const given = process.env.COMPARE_MODEL ?? '';
  const at = given.indexOf('/');
  if (at > 0) return { connection: given.slice(0, at), model: given.slice(at + 1) };
  const model = JSON.parse(readFileSync(join(view, 'model.json'), 'utf8')) as { connections?: { id?: unknown; provider?: unknown; model?: unknown }[] };
  const found = (model.connections ?? []).find((c) => c.provider === 'anthropic' && typeof c.id === 'string' && typeof c.model === 'string' && c.model !== '');
  if (found === undefined) throw new Error('No Anthropic connection on the route: set COMPARE_MODEL to <connection id>/<model>');
  return { connection: String(found.id), model: String(found.model) };
}

const VIEW = agentView();
const PICK = pickOf(VIEW);
const FILES = process.env.COMPARE_AGENT_FILES === '0' ? { agents: [], env: {} } : await readAgentFiles();
const SETUP = {
  model: currentModel(VIEW), models: routeModels(VIEW), mode: permissionMode(VIEW), prompt: systemPrompt(VIEW),
  ...(FILES.agents.length === 0 ? {} : { agents: FILES.agents }), ...(Object.keys(FILES.env).length === 0 ? {} : { env: FILES.env }),
};
process.stderr.write(`chat-compare: the runner side gets ${String(FILES.agents.length)} agent definitions (${FILES.agents.map((agent) => agent.name).join(', ')}) and ${String(Object.keys(FILES.env).length)} settings\n`);

function spawnSide(side: Side, sink: string): ChatChild {
  if (side === 'box') return spawnChatTurn();
  return new RunnerSpawner({ key: () => KEY, setup: () => SETUP, sink: new TranscriptSink(() => sink, (path, offset, bytes) => appendHomeAt(path, offset, bytes, null)), urlFile: URL_FILE, ahead: false }).spawn();
}

interface Seen {
  firstMs: number | null;
  endMs: number | null;
  idleMs: number | null;
  state: string | null;
  tokens: number;
  session: string | null;
  pids: ChatPids | null;
  texts: Map<string, string>;
  stderr: string;
}

function take(seen: Seen, turn: string, at: number, line: Record<string, unknown>): boolean {
  const key = `${String(line.r)}:${String(line.n)}`;
  if (line.t === 'pid' && typeof line.pid === 'number') seen.pids = { pid: line.pid, group: typeof line.group === 'number' ? line.group : null };
  if (line.t === 'session' && typeof line.id === 'string') seen.session = line.id;
  if ((line.t === 'delta' || line.t === 'part') && seen.firstMs === null) seen.firstMs = at;
  const part = line.part as { type?: unknown; text?: unknown } | undefined;
  if (line.t === 'part' && part?.type === 'text') seen.texts.set(key, typeof part.text === 'string' ? part.text : '');
  if (line.t === 'delta' && typeof line.d === 'string') seen.texts.set(key, (seen.texts.get(key) ?? '') + line.d);
  if (line.t === 'done') {
    seen.endMs = at;
    if (typeof line.tokens === 'number') seen.tokens += line.tokens;
    if (line.r === turn) seen.state = typeof line.state === 'string' ? line.state : null;
  }
  if (line.t !== 'idle' || seen.endMs === null) return false;
  seen.idleMs = at;
  return true;
}

function parsed(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function converse(side: Side, child: ChatChild, turn: Record<string, unknown>, started: number, lateMs: number): Promise<Seen> {
  const seen: Seen = { firstMs: null, endMs: null, idleMs: null, state: null, tokens: 0, session: null, pids: null, texts: new Map(), stderr: '' };
  let gone = false;
  child.stderr.on('data', (chunk: Buffer) => { seen.stderr = (seen.stderr + chunk.toString('utf8')).slice(-600); });
  child.on('exit', () => { gone = true; });
  child.on('error', () => { gone = true; });
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (text) => {
    const line = parsed(text);
    if (line !== null) take(seen, String(turn.id), performance.now() - started, line);
  });
  const until = async (ready: () => boolean, ms: number): Promise<void> => {
    const end = performance.now() + ms;
    while (!ready() && !gone && performance.now() < end) await Bun.sleep(200);
  };
  child.stdin.write(`${JSON.stringify(turn)}\n`);
  await until(() => seen.idleMs !== null, TURN_MS);
  const first = seen.idleMs ?? Infinity;
  await until(() => (seen.endMs ?? 0) > first, lateMs);
  if ((seen.endMs ?? 0) > first) await until(() => (seen.idleMs ?? 0) > (seen.endMs ?? 0), 30_000);
  child.stdin.write(`${JSON.stringify({ t: 'end' })}\n`);
  child.stdin.end();
  await until(() => false, 30_000);
  if (!gone && side === 'box') signalChatTurn(child, seen.pids, 'SIGKILL');
  if (!gone && side === 'runner') child.kill('SIGKILL');
  return seen;
}

function boxTranscripts(session: string | null): string[] {
  if (session === null || !SESSION_RE.test(session) || HOME === '') return [];
  const projects = `${HOME}/.claude/projects`;
  const text = asAgentRun(`find ${projects} -path '*${session}*' -name '*.jsonl' -exec cat {} +; find ${projects} -mindepth 2 -maxdepth 2 \\( -name '${session}.jsonl' -o -name '${session}' \\) -prune -exec rm -rf {} +`);
  return [text];
}

const runnerTranscripts = (sink: string): string[] =>
  existsSync(sink) ? [...new Bun.Glob('**/*.jsonl').scanSync({ cwd: sink })].map((name) => readFileSync(join(sink, name), 'utf8')) : [];

interface Usage {
  calls: number;
  input: number;
  cached: number;
  tools: ToolUse[];
}

type Block = { type?: unknown; id?: unknown; name?: unknown; tool_use_id?: unknown; is_error?: unknown };
type Entry = { type?: unknown; timestamp?: unknown; message?: { id?: unknown; usage?: Record<string, unknown>; content?: unknown } };

const num = (value: unknown): number => (typeof value === 'number' ? value : 0);
const blocksOf = (entry: Entry): Block[] => (Array.isArray(entry.message?.content) ? (entry.message.content as Block[]) : []);

function usageOf(texts: string[]): Usage {
  const seen = new Set<string>();
  const asked = new Map<string, { name: string; at: number }>();
  const usage: Usage = { calls: 0, input: 0, cached: 0, tools: [] };
  for (const raw of texts.flatMap((text) => text.split('\n'))) {
    const entry = parsed(raw) as Entry | null;
    const at = Date.parse(String(entry?.timestamp));
    const id = entry?.message?.id;
    if (entry?.type === 'assistant' && typeof id === 'string' && !seen.has(id)) {
      seen.add(id);
      const u = entry.message?.usage ?? {};
      usage.input += num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
      usage.cached += num(u.cache_read_input_tokens);
    }
    for (const block of entry === null ? [] : blocksOf(entry)) {
      if (block.type === 'tool_use' && typeof block.id === 'string') asked.set(block.id, { name: String(block.name), at });
      const ask = block.type === 'tool_result' && typeof block.tool_use_id === 'string' ? asked.get(block.tool_use_id) : undefined;
      if (ask === undefined || typeof block.tool_use_id !== 'string') continue;
      asked.delete(block.tool_use_id);
      usage.tools.push({ name: ask.name, ms: Number.isFinite(at) && Number.isFinite(ask.at) ? at - ask.at : null, failed: block.is_error === true });
    }
  }
  usage.calls = seen.size;
  for (const ask of asked.values()) usage.tools.push({ name: ask.name, ms: null, failed: true });
  return usage;
}

const round = (value: number | null): number | null => (value === null ? null : Math.round(value));

async function runTurn(side: Side, task: Task, scratch: Scratch, run: number): Promise<Record<string, unknown>> {
  asAgentRun(scratchScript(scratch));
  const sink = join(WORK, `${side}-${task.id}-${String(run)}`);
  mkdirSync(sink, { recursive: true });
  const id = `cmp${randomUUID().slice(0, 8)}`;
  const effort = process.env.COMPARE_EFFORT;
  const turn = { t: 'turn', id, prompt: task.prompt, from: { name: 'Chat compare', email: null }, model: PICK, ...(effort === undefined || effort === '' ? {} : { effort }) };
  const started = performance.now();
  const seen = await converse(side, spawnSide(side, sink), turn, started, task.lateMs ?? 0);
  if (side === 'runner') await Bun.sleep(1000);
  const usage = usageOf(side === 'box' ? boxTranscripts(seen.session) : runnerTranscripts(sink));
  const answer = [...seen.texts.values()].join('\n');
  const file = task.id === 'edit' ? asAgentRun(`cat ${SCRATCH}/config.json`) : '';
  const ok = seen.state === 'done' && task.check({ answer, tools: usage.tools, endMs: seen.endMs, file });
  return {
    side, task: task.id, run, ok, state: seen.state, firstMs: round(seen.firstMs), endMs: round(seen.endMs), idleMs: round(seen.idleMs),
    calls: usage.calls, input: usage.input, cacheShare: usage.input === 0 ? null : Math.round((usage.cached / usage.input) * 1000) / 1000,
    tools: usage.tools.length, failed: usage.tools.filter((t) => t.failed).length, toolNames: [...new Set(usage.tools.map((t) => t.name))],
    machineMs: usage.tools.filter((t) => MACHINE.has(t.name.replace(/^mcp__metro__/, '')) && t.ms !== null).map((t) => t.ms),
    ...(seen.state === null ? { stderr: seen.stderr } : {}), ...(SHOW && !ok ? { answer: answer.slice(0, 400) } : {}),
  };
}

function percentile(values: number[], p: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? 0);
}

const numbers = (rows: Record<string, unknown>[], key: string): number[] => rows.map((row) => row[key]).filter((v): v is number => typeof v === 'number');

function summary(rows: Record<string, unknown>[]): Record<string, unknown> {
  const of = (side: Side): Record<string, unknown> => {
    const mine = rows.filter((row) => row.side === side);
    const input = numbers(mine, 'input').reduce((a, b) => a + b, 0);
    const cached = mine.reduce((sum, row) => sum + (typeof row.cacheShare === 'number' && typeof row.input === 'number' ? row.cacheShare * row.input : 0), 0);
    const machine = mine.flatMap((row) => (Array.isArray(row.machineMs) ? (row.machineMs as number[]) : []));
    const byTask = Object.fromEntries([...new Set(mine.map((row) => String(row.task)))].map((task) => {
      const these = mine.filter((row) => row.task === task);
      return [task, { ok: these.filter((row) => row.ok === true).length, of: these.length, firstP50: percentile(numbers(these, 'firstMs'), 0.5), endP50: percentile(numbers(these, 'endMs'), 0.5) }];
    }));
    return {
      turns: mine.length, ok: mine.filter((row) => row.ok === true).length, firstP50: percentile(numbers(mine, 'firstMs'), 0.5), endP50: percentile(numbers(mine, 'endMs'), 0.5),
      calls: numbers(mine, 'calls').reduce((a, b) => a + b, 0), input, cacheShare: input === 0 ? null : Math.round((cached / input) * 1000) / 1000,
      tools: numbers(mine, 'tools').reduce((a, b) => a + b, 0), failed: numbers(mine, 'failed').reduce((a, b) => a + b, 0),
      machineP50: percentile(machine, 0.5), machineP95: percentile(machine, 0.95), byTask,
    };
  };
  return { summary: true, model: PICK.model, box: of('box'), runner: of('runner') };
}

const rows: Record<string, unknown>[] = [];
try {
  const sides = (process.env.COMPARE_SIDES ?? 'box,runner').split(',').filter((side): side is Side => side === 'box' || side === 'runner');
  for (let run = 1; run <= RUNS; run += 1) {
    for (const task of tasks(newScratch(), process.env)) {
      for (const side of run % 2 === 1 ? sides : [...sides].reverse()) {
        const scratch = newScratch();
        const [fresh] = tasks(scratch, { ...process.env, COMPARE_TASKS: task.id });
        if (fresh === undefined) continue;
        const row = await runTurn(side, fresh, scratch, run);
        rows.push(row);
        process.stdout.write(`${JSON.stringify(row)}\n`);
      }
    }
  }
  process.stdout.write(`${JSON.stringify(summary(rows))}\n`);
} finally {
  try {
    asAgentRun(`rm -rf ${SCRATCH}`);
  } catch (err) {
    process.stderr.write(`chat-compare: the scratch folder could not be removed (${err instanceof Error ? err.name : 'error'})\n`);
  }
  rmSync(WORK, { recursive: true, force: true });
}
process.exit(0);
