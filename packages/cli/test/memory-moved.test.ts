import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryRoutine, type MemoryPaths } from '../src/memory.ts';
import { KEY_VAR, MEMORY_TOOL_NAME, SESSIONS_TOOL_NAME, memoryCaller, memoryListed, memorySetUp, routineArgs, routineEnv, routineMcpConfig, type Called, type MemoryCall } from '../src/memory-moved.ts';
import { finishedWorkstreams, settleThroughMetro } from '../src/memory-workstreams.ts';

const KEY = `mk_${'k'.repeat(43)}`;
const WITH_KEY = { id: 'agent000001', key: KEY };
let dir = '';
let server: Server;
let base = '';
let answer: { status: number; body: unknown } = { status: 200, body: { moved: true, dir: null } };
const seen: { path: string; authorization: string; body: string }[] = [];
let skillRefused = false;
let memoryServed = true;
const ACTIVE = { session: 'b1f0c2d4-1111-4222-8333-444455556666', kind: 'main', title: 'Plan the week', lastAt: '2026-12-01T12:00:00.000Z', startedAt: '2026-11-01T08:00:00.000Z', bytes: 4096 };
let listed: unknown[] | 'refused' = [ACTIVE];

function rpcAnswer(rpc: { id: number; method: string; params?: { name?: string } }): Record<string, unknown> {
  if (rpc.method === 'tools/list') return { tools: memoryServed ? [{ name: 'memory', inputSchema: { type: 'object' } }] : [] };
  const name = rpc.params?.name ?? '';
  if (name === 'sessions') return listed === 'refused' ? { content: [{ type: 'text', text: 'Error: only the daily memory routine reads sessions.' }], isError: true } : { content: [{ type: 'text', text: `${String(listed.length)} sessions` }], structuredContent: { sessions: listed } };
  const isError = name === 'skill' && skillRefused;
  return { content: [{ type: 'text', text: isError ? 'mcp.metro.box is unavailable, try again.' : `did ${name}` }], ...(isError ? { isError: true } : {}) };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
    req.on('end', () => {
      seen.push({ path: req.url ?? '', authorization: req.headers.authorization ?? '', body });
      if (req.url === '/mcp/memory') {
        const rpc = JSON.parse(body) as { id: number; method: string; params?: { name?: string } };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: rpcAnswer(rpc) }));
        return;
      }
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-memory-moved-'));
  seen.length = 0;
  skillRefused = false;
  memoryServed = true;
  listed = [ACTIVE];
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the routine asks Metro whether the memory is set up', () => {
  test('from the daemon on this machine with the agent key', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    expect(await memorySetUp(base, KEY)).toBe(true);
    expect(seen[0]).toMatchObject({ path: '/mcp/memory/state', authorization: `Bearer ${KEY}` });
  });

  test('not set up for an older daemon or no memory yet; unknown when Metro does not answer', async () => {
    answer = { status: 404, body: {} };
    expect(await memorySetUp(base, KEY)).toBe(false);
    answer = { status: 200, body: { moved: false, dir: null } };
    expect(await memorySetUp(base, KEY)).toBe(false);
    expect(await memorySetUp(base, null)).toBeNull();
    answer = { status: 500, body: {} };
    expect(await memorySetUp(base, KEY)).toBeNull();
    expect(await memorySetUp('http://127.0.0.1:1', KEY)).toBeNull();
  });

  test('and whether the daemon lists the memory tool for it', async () => {
    expect(await memoryListed(base, KEY)).toBe(true);
    memoryServed = false;
    expect(await memoryListed(base, KEY)).toBe(false);
    expect(await memoryListed('http://127.0.0.1:1', KEY)).toBe(false);
  });
});

const NUMBER_WIDTH = 6;

function fakeMemory(notes: Map<string, string>, page = 1_000): { call: MemoryCall; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const fail = (text: string): Called => ({ ok: false, text });
  const pathOf = (value: unknown): string => String(value).replace(/^\/memories\/?/, '');
  const view = (args: Record<string, unknown>): Called => {
    const path = pathOf(args.path);
    const text = notes.get(path);
    if (text === undefined) {
      const inside = [...notes.keys()].filter((note) => note.startsWith(`${path}/`)).map((note) => note.slice(path.length + 1));
      if (inside.length === 0) return fail(`Error: The path /memories/${path} does not exist`);
      return { ok: true, text: ['Here\'re the files', `1K\t/memories/${path}`, ...inside.map((entry) => `1K\t/memories/${path}/${entry}`)].join('\n') };
    }
    const lines = text.split('\n');
    const [first, asked] = (args.view_range as [number, number] | undefined) ?? [1, -1];
    const last = asked === -1 ? lines.length : Math.min(asked, lines.length);
    const shown = lines.slice(first - 1, Math.min(last, first - 1 + page)).map((line, i) => `${String(first + i).padStart(NUMBER_WIDTH, ' ')}\t${line}`);
    const next = first + shown.length;
    const more = next <= last ? [`[The note goes on after line ${String(next - 1)} of ${String(lines.length)}: view the rest with view_range [${String(next)}, ${String(asked)}].]`] : [];
    return { ok: true, text: [`Here's the content of /memories/${path} (revision 1) with line numbers:`, ...shown, ...more].join('\n') };
  };
  const call: MemoryCall = (tool, args) => {
    calls.push({ tool, ...args });
    if (tool !== 'memory') return Promise.resolve(fail('unknown tool'));
    if (args.command === 'view') return Promise.resolve(view(args));
    if (args.command === 'rename') {
      const from = pathOf(args.old_path);
      const text = notes.get(from);
      if (text === undefined || from.endsWith('refused.md')) return Promise.resolve(fail('Error: refused'));
      notes.delete(from);
      notes.set(pathOf(args.new_path), text);
      return Promise.resolve({ ok: true, text: 'Successfully renamed' });
    }
    if (args.command === 'str_replace') {
      const path = pathOf(args.path);
      const text = notes.get(path) ?? '';
      const parts = text.split(String(args.old_str));
      if (parts.length !== 2) return Promise.resolve(fail('No replacement was performed'));
      notes.set(path, parts.join(String(args.new_str)));
      return Promise.resolve({ ok: true, text: 'The memory file has been edited' });
    }
    return Promise.resolve(fail('unknown command'));
  };
  return { call, calls };
}

const note = (status: string): string => `---\nname: x\nmetadata:\n  status: ${status}\n---\n# X\n`;

describe('the run of the routine', () => {
  test('has the memory and sessions tools only: no file tool, no shell, and the key never in its arguments', () => {
    const args = routineArgs('go', 'http://127.0.0.1:8420', 'Be kind.');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--mcp-config'));
    expect(allowed).toEqual(['mcp__metro__memory', 'mcp__metro__sessions']);
    expect(MEMORY_TOOL_NAME).toBe('mcp__metro__memory');
    expect(SESSIONS_TOOL_NAME).toBe('mcp__metro__sessions');
    expect(args.join(' ')).not.toMatch(/Bash|Write|Edit\(|WebFetch|Agent|memory_|mk_/);
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disable-slash-commands');
    expect(JSON.parse(routineMcpConfig('http://127.0.0.1:8420'))).toEqual({ mcpServers: { metro: { type: 'http', url: 'http://127.0.0.1:8420/mcp/memory', headers: { authorization: `Bearer \${${KEY_VAR}}` } } } });
    expect(args[args.indexOf('--mcp-config') + 1]).toBe(routineMcpConfig('http://127.0.0.1:8420'));
    const env = routineEnv({ HOME: '/home/agent', METRO_SESSION: 'voice' }, KEY);
    expect(env).toEqual({ HOME: '/home/agent', METRO_SESSION: 'memory', [KEY_VAR]: KEY, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_TOOL_SEARCH: 'false' });
    expect(routineArgs('go', 'http://127.0.0.1:8420', null)).not.toContain('--append-system-prompt');
  });

  test('settles finished workstreams through the memory tool: reads their first lines, renames them and fixes their index lines', async () => {
    const notes = new Map<string, string>([
      ['workstreams/active/done.md', note('completed')],
      ['workstreams/active/going.md', note('active')],
      ['workstreams/active/unlisted.md', note('abandoned')],
      ['workstreams/active/twice.md', note('parked')],
      ['workstreams/active/sub/deep.md', note('completed')],
      ['workstreams/completed/twice.md', note('parked')],
      ['MEMORY.md', ['# Index', ...Array.from({ length: 30 }, (_, i) => `- line ${String(i)}`), '- [Done](workstreams/active/done.md): finished', '- [Going](workstreams/active/going.md)', 'See workstreams/active/done.md again'].join('\n')],
    ]);
    const memory = fakeMemory(notes, 10);
    const finished = await finishedWorkstreams(memory.call);
    expect(finished.sort()).toEqual(['done.md', 'unlisted.md']);
    expect(memory.calls.filter((call) => call.command === 'view' && call.path === '/memories/workstreams/active/done.md')).toEqual([{ tool: 'memory', command: 'view', path: '/memories/workstreams/active/done.md', view_range: [1, 40] }]);
    expect(await settleThroughMetro(finished.sort(), memory.call)).toEqual(['done.md', 'unlisted.md']);
    expect(notes.has('workstreams/completed/done.md')).toBe(true);
    expect(notes.has('workstreams/active/done.md')).toBe(false);
    const index = notes.get('MEMORY.md') ?? '';
    expect(index).toContain('- [Done](workstreams/completed/done.md): finished');
    expect(index).toContain('See workstreams/completed/done.md again');
    expect(index).toContain('- [Going](workstreams/active/going.md)');
    expect(memory.calls.filter((call) => call.command === 'str_replace')).toHaveLength(2);
    expect(memory.calls.every((call) => call.tool === 'memory')).toBe(true);
    notes.set('workstreams/active/refused.md', note('completed'));
    expect(await settleThroughMetro(['refused.md'], fakeMemory(notes).call)).toEqual([]);
    expect(await finishedWorkstreams(fakeMemory(new Map()).call)).toEqual([]);
  });

  test('calls the routine endpoint with the agent key, as JSON-RPC', async () => {
    const call = memoryCaller(base, KEY);
    expect(await call('memory', { command: 'view', path: '/memories' })).toEqual({ ok: true, text: 'did memory' });
    expect(seen.at(-1)).toMatchObject({ path: '/mcp/memory', authorization: `Bearer ${KEY}` });
    expect(JSON.parse(seen.at(-1)?.body ?? '{}')).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'memory', arguments: { command: 'view', path: '/memories' } } });
    expect((await memoryCaller('http://127.0.0.1:1', KEY)('memory', {})).ok).toBe(false);
    expect(await call('sessions', { action: 'list', since: '2026-12-01T00:00:00Z' })).toEqual({ ok: true, text: '1 sessions', structured: { sessions: [ACTIVE] } });
  });

  async function runWith(agent: Record<string, unknown>, at: string): Promise<{ code: number; lock: boolean }> {
    const agents = join(dir, 'agents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'agent.json'), JSON.stringify(agent));
    const before = process.env.METRO_AGENTS_DIR;
    process.env.METRO_AGENTS_DIR = agents;
    try {
      const paths: MemoryPaths = { state: join(dir, 'state.json'), lock: join(dir, 'routine.lock') };
      const code = await memoryRoutine(paths, new Date('2026-12-02T00:00:00Z'), at);
      return { code, lock: existsSync(paths.lock) };
    } finally {
      if (before === undefined) delete process.env.METRO_AGENTS_DIR;
      else process.env.METRO_AGENTS_DIR = before;
    }
  }

  test('skips without an agent key, even when Metro would answer, since it cannot ask whether the memory is set up', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    expect(await runWith({ id: 'agent000001' }, base)).toEqual({ code: 0, lock: false });
    expect(seen).toEqual([]);
  });

  test('skips, and lets the lock go, when Metro does not answer', async () => {
    expect(await runWith(WITH_KEY, 'http://127.0.0.1:1')).toEqual({ code: 0, lock: false });
  });

  test('skips while Metro has not set up the memory, and with a daemon too old to say, since there is no other place to write', async () => {
    for (const reply of [{ status: 200, body: { moved: false, dir: null } }, { status: 404, body: { error: 'not found' } }]) {
      answer = reply;
      seen.length = 0;
      expect(await runWith(WITH_KEY, base)).toEqual({ code: 0, lock: false });
      expect(seen.map((ask) => ask.path)).toEqual(['/mcp/memory/state']);
      expect(existsSync(join(dir, 'state.json'))).toBe(false);
    }
  });

  test('skips while the daemon lists no memory tool, so the window of sessions is kept for the next run', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    memoryServed = false;
    expect(await runWith(WITH_KEY, base)).toEqual({ code: 0, lock: false });
    expect(seen.map((ask) => ask.path)).toEqual(['/mcp/memory/state', '/mcp/memory']);
    expect(existsSync(join(dir, 'state.json'))).toBe(false);
  });

  test('loads the memory skill through Metro with the skill tool, and skips with the reason when that load fails', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    skillRefused = true;
    expect(await runWith(WITH_KEY, base)).toEqual({ code: 0, lock: false });
    const calls = seen.filter((ask) => ask.path === '/mcp/memory' && ask.body.includes('tools/call')).map((ask) => JSON.parse(ask.body) as Record<string, unknown>);
    expect(calls.map((call) => call.params)).toEqual([{ name: 'sessions', arguments: { action: 'list', since: '2026-12-01T00:00:00.000Z' } }, { name: 'skill', arguments: { name: 'memory' } }]);
    expect(seen.every((ask) => ask.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(existsSync(join(dir, 'state.json'))).toBe(false);
  });

  test('asks Metro which sessions were active since the last run, and stops without loading the skill when none was', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    for (const none of [[], [{ ...ACTIVE, session: '../../etc/passwd' }, { ...ACTIVE, kind: 'worker' }, { ...ACTIVE, lastAt: 'yesterday' }, { ...ACTIVE, bytes: -1 }]]) {
      listed = none;
      seen.length = 0;
      expect(await runWith(WITH_KEY, base)).toEqual({ code: 0, lock: false });
      expect(seen.filter((ask) => ask.body.includes('"skill"'))).toEqual([]);
      expect(existsSync(join(dir, 'state.json'))).toBe(false);
    }
  });

  test('stops, and keeps the window for the next run, when Metro refuses the list', async () => {
    answer = { status: 200, body: { moved: true, dir: null } };
    listed = 'refused';
    expect(await runWith(WITH_KEY, base)).toEqual({ code: 0, lock: false });
    expect(seen.filter((ask) => ask.body.includes('"skill"'))).toEqual([]);
    expect(existsSync(join(dir, 'state.json'))).toBe(false);
  });
});
