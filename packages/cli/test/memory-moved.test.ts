import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finishedWorkstreams, memoryRoutine, routineEnv, routinePrompt, type MemoryPaths } from '../src/memory.ts';
import { KEY_VAR, MEMORY_TOOL_NAMES, memoryCaller, memoryMode, movedRoutineArgs, movedRoutineEnv, routineMcpConfig, settleThroughMetro, type MemoryCall } from '../src/memory-moved.ts';

const KEY = `mk_${'k'.repeat(43)}`;
let dir = '';
let server: Server;
let base = '';
let answer: { status: number; body: unknown } = { status: 200, body: { moved: true, dir: '/var/lib/metro/memory/notes' } };
const seen: { path: string; authorization: string; body: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
    req.on('end', () => {
      seen.push({ path: req.url ?? '', authorization: req.headers.authorization ?? '', body });
      if (req.url === '/mcp/memory') {
        const rpc = JSON.parse(body) as { id: number; params: { name: string } };
        const isError = rpc.params.name === 'memory_edit' && body.includes('refuse');
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: `did ${rpc.params.name}` }], ...(isError ? { isError: true } : {}) } }));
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
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the routine asks Metro where memory lives', () => {
  test('moved, with the copy, from the daemon on this machine with the agent key', async () => {
    answer = { status: 200, body: { moved: true, dir: '/var/lib/metro/memory/notes' } };
    expect(await memoryMode(base, KEY)).toEqual({ moved: true, dir: '/var/lib/metro/memory/notes' });
    expect(seen[0]).toMatchObject({ path: '/mcp/memory/state', authorization: `Bearer ${KEY}` });
  });

  test('not moved for an older daemon or no agent; unknown when Metro does not answer or answers nonsense', async () => {
    answer = { status: 404, body: {} };
    expect(await memoryMode(base, KEY)).toEqual({ moved: false, dir: null });
    answer = { status: 200, body: { moved: false, dir: null } };
    expect(await memoryMode(base, KEY)).toEqual({ moved: false, dir: null });
    expect(await memoryMode(base, null)).toBeNull();
    answer = { status: 500, body: {} };
    expect(await memoryMode(base, KEY)).toBeNull();
    answer = { status: 200, body: { moved: true, dir: 'relative/notes' } };
    expect(await memoryMode(base, KEY)).toBeNull();
    expect(await memoryMode('http://127.0.0.1:1', KEY)).toBeNull();
  });
});

describe('the run of a moved agent', () => {
  test('has the memory tools only: no Write, no Edit, no shell, and the key never in its arguments', () => {
    const args = movedRoutineArgs('go', 'http://127.0.0.1:8420', 'Be kind.');
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
    const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--mcp-config'));
    expect(allowed).toEqual(['Read', 'Glob', 'Grep', ...MEMORY_TOOL_NAMES]);
    expect(MEMORY_TOOL_NAMES).toEqual(['mcp__metro__memory_write', 'mcp__metro__memory_edit', 'mcp__metro__memory_delete', 'mcp__metro__memory_move']);
    expect(args.join(' ')).not.toMatch(/Bash|Write|Edit\(|WebFetch|Agent|mk_/);
    expect(args).toContain('--strict-mcp-config');
    expect(JSON.parse(routineMcpConfig('http://127.0.0.1:8420'))).toEqual({ mcpServers: { metro: { type: 'http', url: 'http://127.0.0.1:8420/mcp/memory', headers: { authorization: `Bearer \${${KEY_VAR}}` } } } });
    expect(args[args.indexOf('--mcp-config') + 1]).toBe(routineMcpConfig('http://127.0.0.1:8420'));
    const env = movedRoutineEnv(routineEnv({ HOME: '/home/agent' }), KEY);
    expect(env).toEqual({ HOME: '/home/agent', METRO_SESSION: 'memory', [KEY_VAR]: KEY, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_TOOL_SEARCH: 'false' });
  });

  test('is told the folder is a read-only copy written through the memory tools', () => {
    const paths: MemoryPaths = { claude: '/c', memory: '/var/lib/metro/memory/notes', skill: '/s', state: '/st', lock: '/l' };
    const prompt = routinePrompt(new Date('2026-12-02T00:00:00Z'), new Date('2026-12-01T00:00:00Z'), paths, [], true);
    expect(prompt).toContain('Memory folder: /var/lib/metro/memory/notes. It is a read-only copy Metro keeps');
    expect(prompt).toContain('mcp__metro__memory_write');
    expect(routinePrompt(new Date('2026-12-02T00:00:00Z'), new Date('2026-12-01T00:00:00Z'), paths, [])).not.toContain('read-only copy');
  });

  test('settles finished workstreams by moving them through Metro and fixing their index lines', async () => {
    const copy = join(dir, 'copy');
    const note = (status: string): string => `---\nname: x\nmetadata:\n  status: ${status}\n---\n`;
    mkdirSync(join(copy, 'workstreams', 'active'), { recursive: true });
    mkdirSync(join(copy, 'workstreams', 'completed'), { recursive: true });
    writeFileSync(join(copy, 'workstreams', 'active', 'done.md'), note('completed'));
    writeFileSync(join(copy, 'workstreams', 'active', 'going.md'), note('active'));
    writeFileSync(join(copy, 'workstreams', 'active', 'unlisted.md'), note('abandoned'));
    writeFileSync(join(copy, 'MEMORY.md'), '- [Done](workstreams/active/done.md)\n');
    const calls: { tool: string; args: Record<string, unknown> }[] = [];
    const call: MemoryCall = (tool, args) => {
      calls.push({ tool, args });
      return Promise.resolve({ ok: true, text: 'ok' });
    };
    expect((await settleThroughMetro(copy, finishedWorkstreams(copy).sort(), call)).sort()).toEqual(['done.md', 'unlisted.md']);
    expect(calls).toEqual([
      { tool: 'memory_move', args: { path: 'workstreams/active/done.md', to: 'workstreams/completed/done.md' } },
      { tool: 'memory_move', args: { path: 'workstreams/active/unlisted.md', to: 'workstreams/completed/unlisted.md' } },
      { tool: 'memory_edit', args: { path: 'MEMORY.md', old: 'workstreams/active/done.md', new: 'workstreams/completed/done.md', all: true } },
    ]);
    const refused: MemoryCall = () => Promise.resolve({ ok: false, text: 'no' });
    expect(await settleThroughMetro(copy, ['done.md'], refused)).toEqual([]);
  });

  test('calls the routine endpoint with the agent key, as JSON-RPC', async () => {
    const call = memoryCaller(base, KEY);
    expect(await call('memory_move', { path: 'a.md', to: 'b.md' })).toEqual({ ok: true, text: 'did memory_move' });
    expect(seen.at(-1)).toMatchObject({ path: '/mcp/memory', authorization: `Bearer ${KEY}` });
    expect(JSON.parse(seen.at(-1)?.body ?? '{}')).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'memory_move', arguments: { path: 'a.md', to: 'b.md' } } });
    expect(await call('memory_edit', { old: 'refuse' })).toEqual({ ok: false, text: 'did memory_edit' });
    expect((await memoryCaller('http://127.0.0.1:1', KEY)('memory_move', {})).ok).toBe(false);
  });

  test('skips without an agent key, even when Metro would answer, since it cannot ask where memory lives', async () => {
    answer = { status: 200, body: { moved: false, dir: null } };
    const agents = join(dir, 'agents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'agent.json'), JSON.stringify({ id: 'agent000001' }));
    const before = process.env.METRO_AGENTS_DIR;
    process.env.METRO_AGENTS_DIR = agents;
    try {
      const paths: MemoryPaths = { claude: join(dir, 'claude'), memory: join(dir, 'memory'), skill: join(dir, 'SKILL.md'), state: join(dir, 'state.json'), lock: join(dir, 'routine.lock') };
      writeFileSync(paths.skill, '---\nname: memory\n---\n');
      const transcript = join(paths.claude, 'projects', '-home-agent', 'a.jsonl');
      mkdirSync(join(transcript, '..'), { recursive: true });
      writeFileSync(transcript, '{}\n');
      utimesSync(transcript, new Date('2026-12-01T12:00:00Z'), new Date('2026-12-01T12:00:00Z'));
      expect(await memoryRoutine(paths, new Date('2026-12-02T00:00:00Z'), base)).toBe(0);
      expect(existsSync(paths.memory)).toBe(false);
      expect(existsSync(paths.lock)).toBe(false);
      expect(seen).toEqual([]);
    } finally {
      if (before === undefined) delete process.env.METRO_AGENTS_DIR;
      else process.env.METRO_AGENTS_DIR = before;
    }
  });

  test('skips, and lets the lock go, when Metro does not answer, so it never writes the old folder by mistake', async () => {
    const agents = join(dir, 'agents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'agent.json'), JSON.stringify({ id: 'agent000001', key: KEY }));
    const before = process.env.METRO_AGENTS_DIR;
    process.env.METRO_AGENTS_DIR = agents;
    try {
      const paths: MemoryPaths = { claude: join(dir, 'claude'), memory: join(dir, 'memory'), skill: join(dir, 'SKILL.md'), state: join(dir, 'state.json'), lock: join(dir, 'routine.lock') };
      writeFileSync(paths.skill, '---\nname: memory\n---\n');
      const transcript = join(paths.claude, 'projects', '-home-agent', 'a.jsonl');
      mkdirSync(join(transcript, '..'), { recursive: true });
      writeFileSync(transcript, '{}\n');
      utimesSync(transcript, new Date('2026-12-01T12:00:00Z'), new Date('2026-12-01T12:00:00Z'));
      expect(await memoryRoutine(paths, new Date('2026-12-02T00:00:00Z'), 'http://127.0.0.1:1')).toBe(0);
      expect(existsSync(paths.memory)).toBe(false);
      expect(existsSync(paths.lock)).toBe(false);
    } finally {
      if (before === undefined) delete process.env.METRO_AGENTS_DIR;
      else process.env.METRO_AGENTS_DIR = before;
    }
  });
});
