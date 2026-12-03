import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { setKeyMap } from '../src/agents/keys.ts';
import { NOT_MOVED_YET } from '../src/agent-memory/changes.ts';
import { startAgentMemory, stopAgentMemory, type AgentMemory } from '../src/agent-memory/agent-memory.ts';
import { handleMemoryEndpoint } from '../src/mcp/memory-endpoint.ts';
import { announceToolList, createMetroMcp } from '../src/mcp/index.ts';
import { toolList, toolSchemaSignature } from '../src/mcp/tool-dispatch.ts';
import { FakeMemoryApi, KEY, memoryBox, memoryFor, type MemoryBox } from './agent-memory-helper.ts';
import { OWNER } from './org-models-fixture.ts';
import { initSession, openGet, RUNNER } from './mcp-probe.ts';

const AGENT_KEY = `mk_${'m'.repeat(43)}`;
const AGENT = 'agent000001';
const MEMORY_TOOLS = ['memory_delete', 'memory_edit', 'memory_move', 'memory_write'];

const boxes: MemoryBox[] = [];
afterEach(() => {
  stopAgentMemory();
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});
const made = (): MemoryBox => {
  const b = memoryBox();
  boxes.push(b);
  return b;
};

function movedApi(): FakeMemoryApi {
  const api = new FakeMemoryApi();
  api.moved = true;
  api.imported = { imported: 0, refused: [] };
  return api;
}

async function synced(b: MemoryBox, api: FakeMemoryApi): Promise<AgentMemory> {
  const memory = memoryFor(b, api);
  await memory.copy.sync();
  writeMoved(b);
  return memoryFor(b, api);
}

function writeMoved(b: MemoryBox): void {
  writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, project: 'p', folder: null, snapshotAt: 1, answer: { imported: 0, refused: [] }, refusedAfter: [], cleaned: true }));
}

const copied = (b: MemoryBox, path: string): string => readFileSync(join(b.memoryHome, 'notes', ...path.split('/')), 'utf8');
const lastKind = (api: FakeMemoryApi): unknown => api.asked.at(-1)?.body.kind;

describe('the memory tools', () => {
  test('write a new note and put it in the copy at once, with its revision in the answer', async () => {
    const b = made();
    const api = movedApi();
    const memory = await synced(b, api);
    const answer = await memory.change('memory_write', { path: 'knowledge/facts/tea.md', text: '# Tea\n- 2026-12-02: green.\n' }, 'agent');
    expect(answer.error).toBe(false);
    expect(answer.text).toContain('Saved knowledge/facts/tea.md (revision 1');
    expect(copied(b, 'knowledge/facts/tea.md')).toBe('# Tea\n- 2026-12-02: green.\n');
    expect(lastKind(api)).toBe('agent');
    expect(api.asked.at(-1)?.body.revision).toBeUndefined();
  });

  test('a whole rewrite names the revision of the copy, so a change the copy has not seen is refused', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'one');
    const memory = await synced(b, api);
    expect((await memory.change('memory_write', { path: 'a.md', text: 'two' }, 'agent')).error).toBe(false);
    expect(api.asked.at(-1)?.body.revision).toBe(1);
    api.put('a.md', 'changed on the page');
    const refused = await memory.change('memory_write', { path: 'a.md', text: 'three' }, 'agent');
    expect(refused).toEqual({ error: true, text: 'This note changed since you read it. Reload it and make your change again.' });
    await memory.copy.sync();
    expect(copied(b, 'a.md')).toBe('changed on the page');
  });

  test('edit relays the api when the text is missing or found twice, and edits the current text', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'x y x');
    const memory = await synced(b, api);
    expect((await memory.change('memory_edit', { path: 'a.md', old: 'x', new: 'z' }, 'agent')).text).toContain('is in the note 2 times');
    expect((await memory.change('memory_edit', { path: 'a.md', old: 'q', new: 'z' }, 'agent')).text).toContain('is not in the note');
    expect((await memory.change('memory_edit', { path: 'a.md', old: '', new: 'z' }, 'agent')).text).toContain('old must not be empty');
    expect((await memory.change('memory_edit', { path: 'a.md', old: 'x', new: 'z', all: true }, 'routine')).error).toBe(false);
    expect(copied(b, 'a.md')).toBe('z y z');
    expect(lastKind(api)).toBe('routine');
  });

  test('delete and move take the note out of its old place in the copy', async () => {
    const b = made();
    const api = movedApi();
    api.put('workstreams/active/w.md', 'W');
    api.put('gone.md', 'G');
    api.put('old.md', 'O');
    api.put('reused.md', null);
    const memory = await synced(b, api);
    expect((await memory.change('memory_delete', { path: 'gone.md' }, 'agent')).text).toContain('Deleted gone.md');
    expect(existsSync(join(b.memoryHome, 'notes', 'gone.md'))).toBe(false);
    expect((await memory.change('memory_move', { path: 'workstreams/active/w.md', to: 'workstreams/completed/w.md' }, 'agent')).text).toContain('Moved workstreams/active/w.md to workstreams/completed/w.md');
    expect(existsSync(join(b.memoryHome, 'notes', 'workstreams', 'active'))).toBe(false);
    expect(copied(b, 'workstreams/completed/w.md')).toBe('W');
    expect((await memory.change('memory_move', { path: 'old.md', to: 'reused.md' }, 'agent')).error).toBe(false);
    expect(existsSync(join(b.memoryHome, 'notes', 'old.md'))).toBe(false);
    expect(copied(b, 'reused.md')).toBe('O');
    expect((await memory.copy.sync()).matches).toBe(true);
  });

  test("a limit is the api's own sentence, shown to the agent as a tool error", async () => {
    const b = made();
    const api = movedApi();
    api.noteBytes = 4;
    const memory = await synced(b, api);
    expect(await memory.change('memory_write', { path: 'big.md', text: 'too long' }, 'agent')).toEqual({ error: true, text: 'A note holds 1 MiB at most.' });
    api.fail = 'drop';
    expect(await memory.change('memory_write', { path: 'a.md', text: 'x' }, 'agent')).toEqual({ error: true, text: 'Metro could not reach api.metro.box. Try again.' });
  });

  test('hostile input is refused before anything reaches api.metro.box', async () => {
    const b = made();
    const api = movedApi();
    const memory = await synced(b, api);
    const before = api.asked.length;
    for (const path of ['../x.md', '..', '.hidden.md', 'a/.b/c.md', 'a/b/c/d/e/f/g.md', 'tab\there.md', 'nul\u0000.md', 'x'.repeat(2000), 'note.txt', 42, undefined])
      expect((await memory.change('memory_write', { path, text: 'x' }, 'agent')).text).toContain('A note path is up to 5 folders');
    expect((await memory.change('memory_move', { path: 'a.md', to: '../b.md' }, 'agent')).text).toContain('to: A note path');
    expect((await memory.change('memory_write', { path: 'a.md', text: 'x'.repeat(9 * 1024 * 1024) }, 'agent')).text).toContain('too large');
    expect((await memory.change('memory_write', { path: 'a.md', text: { not: 'text' } }, 'agent')).text).toBe('text must be text.');
    expect(api.asked.length).toBe(before);
    expect(existsSync(join(b.memoryHome, 'x.md'))).toBe(false);
  });

  test('before Metro set up the memory every tool says so, and asks nothing', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    expect(await memory.change('memory_write', { path: 'a.md', text: 'x' }, 'agent')).toEqual({ error: true, text: NOT_MOVED_YET });
    expect(api.asked).toEqual([]);
  });
});

let server: Server;
let base = '';

beforeAll(async () => {
  setKeyMap([{ key: AGENT_KEY, agentId: AGENT }]);
  const mcp = await createMetroMcp({ liveEvents: false });
  server = createServer((req, res) => {
    if (handleMemoryEndpoint(req, res)) return;
    mcp.httpHandler(req, res).catch(() => res.writeHead(500).end());
  });
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const bound = await new Promise<boolean>((resolve) => {
      server.once('error', () => { resolve(false); });
      server.listen(port, '127.0.0.1', () => { resolve(true); });
    });
    if (bound) {
      base = `http://127.0.0.1:${String(port)}`;
      break;
    }
  }
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => { resolve(); }));
});

const rpc = async (path: string, body: unknown, key = AGENT_KEY, session?: string): Promise<Response> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session === undefined ? {} : { 'mcp-session-id': session }) },
    body: JSON.stringify(body),
  });

async function resultOf(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  const line = text.split('\n').find((l) => l.startsWith('data: '));
  return JSON.parse(line === undefined ? text : line.slice(6)) as Record<string, unknown>;
}

function started(b: MemoryBox, api: FakeMemoryApi): AgentMemory {
  return startAgentMemory({ owner: () => OWNER, key: () => KEY, api: api.api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, spacingMs: 0 }, 3_600_000);
}

describe('where the memory tools are served', () => {
  test('the agent session lists them only once memory moved, always loaded and with no approval field', async () => {
    const b = made();
    const api = movedApi();
    const before = toolSchemaSignature();
    expect(toolList().tools.filter((t) => t.name.startsWith('memory_'))).toEqual([]);
    await memoryFor(b, api).copy.sync();
    writeMoved(b);
    started(b, api);
    const listed = toolList().tools.filter((t) => t.name.startsWith('memory_'));
    expect(listed.map((t) => t.name).sort()).toEqual(MEMORY_TOOLS);
    for (const tool of listed) {
      expect(tool._meta).toEqual({ 'anthropic/alwaysLoad': true });
      expect(Object.keys(tool.inputSchema.properties as object)).not.toContain('approval');
    }
    expect(listed.find((t) => t.name === 'memory_delete')?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    expect(toolSchemaSignature()).not.toBe(before);
  });

  test('the agent session calls them as the agent, the routine endpoint as the routine, with the agent key only', async () => {
    const b = made();
    const api = movedApi();
    await memoryFor(b, api).copy.sync();
    writeMoved(b);
    started(b, api);
    const opened = await rpc('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: RUNNER, version: '0' } } });
    const session = opened.headers.get('mcp-session-id') ?? '';
    await opened.body?.cancel();
    const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'memory_write', arguments: { path: 'a.md', text: 'from the session' } } };
    const viaSession = await resultOf(await rpc('/mcp', call, AGENT_KEY, session));
    expect(JSON.stringify(viaSession)).toContain('Saved a.md');
    expect(api.asked.at(-1)?.body.kind).toBe('agent');
    expect((await rpc('/mcp/memory', call, 'mk_wrong')).status).toBe(401);
    const init = await resultOf(await rpc('/mcp/memory', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '0' } } }));
    expect(init.result).toMatchObject({ serverInfo: { name: 'metro' } });
    const list = await resultOf(await rpc('/mcp/memory', { jsonrpc: '2.0', id: 3, method: 'tools/list' }));
    expect(((list.result as { tools: { name: string }[] }).tools).map((t) => t.name).sort()).toEqual(MEMORY_TOOLS);
    const routine = await resultOf(await rpc('/mcp/memory', { ...call, params: { name: 'memory_edit', arguments: { path: 'a.md', old: 'session', new: 'routine' } } }));
    expect(JSON.stringify(routine)).toContain('Changed a.md');
    expect(api.asked.at(-1)?.body.kind).toBe('routine');
    const other = await resultOf(await rpc('/mcp/memory', { ...call, params: { name: 'send', arguments: { line: 'x', text: 'y' } } }));
    expect(other.result).toMatchObject({ isError: true });
    expect((await fetch(`${base}/mcp/memory`, { headers: { authorization: `Bearer ${AGENT_KEY}` } })).status).toBe(405);
    const state = await fetch(`${base}/mcp/memory/state`, { headers: { authorization: `Bearer ${AGENT_KEY}` } });
    expect(await state.json()).toEqual({ moved: true, dir: join(b.memoryHome, 'notes') });
    expect((await fetch(`${base}/mcp/memory/state`)).status).toBe(401);
    expect((await fetch(`${base}/mcp/memory/state`, { headers: { authorization: `Bearer ${AGENT_KEY}`, 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'box.ts.net' } })).status).toBe(401);
  });

  test('a session open before Metro set the memory up is told at once that the tool list changed', async () => {
    const b = made();
    const url = `${base}/mcp?token=${AGENT_KEY}`;
    const stream = await openGet(url, await initSession(url, RUNNER));
    try {
      const memory = startAgentMemory({ owner: () => OWNER, key: () => KEY, api: new FakeMemoryApi().api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, spacingMs: 0, onMoved: announceToolList }, 3_600_000);
      await memory.care();
      for (let i = 0; i < 50 && !stream.raw().includes('notifications/tools/list_changed'); i += 1) await Bun.sleep(20);
      expect(memory.moved()).toBe(true);
      expect(stream.raw()).toContain('notifications/tools/list_changed');
    } finally {
      await stream.stop();
    }
  });

  test('before Metro set up the memory the routine endpoint lists nothing and the state says so', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    api.fail = 'drop';
    started(b, api);
    const list = await resultOf(await rpc('/mcp/memory', { jsonrpc: '2.0', id: 3, method: 'tools/list' }));
    expect(list.result).toEqual({ tools: [] });
    const state = await fetch(`${base}/mcp/memory/state`, { headers: { authorization: `Bearer ${AGENT_KEY}` } });
    expect(await state.json()).toEqual({ moved: false, dir: null });
  });
});
