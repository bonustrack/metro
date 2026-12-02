import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { handleClaudeRequest } from '../src/claude/api.js';
import { MEMORY_ON_METRO } from '../src/claude/files.ts';
import { FakeMemoryApi, KEY, memoryBox, memoryFor, type MemoryBox } from './agent-memory-helper.ts';
import { auth } from './identity-helper.ts';
import { OWNER as ORG } from './org-models-fixture.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
const PROJECT = '-home-agent';

let b: MemoryBox;
let server: Server;
let base = '';

beforeAll(async () => {
  b = memoryBox();
  mkdirSync(join(b.claude, 'projects', PROJECT), { recursive: true });
  mkdirSync(join(b.claude, 'projects', 'other', 'memory'), { recursive: true });
  const api = new FakeMemoryApi();
  api.moved = true;
  api.imported = { imported: 2, refused: [] };
  api.put('MEMORY.md', '- [Tea](knowledge/facts/tea.md)\n');
  api.put('knowledge/facts/tea.md', '# Tea\n');
  await memoryFor(b, api).copy.sync();
  writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, project: PROJECT, folder: null, snapshotAt: 1, answer: { imported: 2, refused: [] }, refusedAfter: [], cleaned: true }));
  startAgentMemory({ owner: () => ORG, key: () => KEY, api: api.api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, backup: b.backup, chatsRunning: () => 0, spacingMs: 0 }, 3_600_000);
  server = createServer((req, res) => {
    if (handleClaudeRequest(req, res, { dir: () => b.claude })) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(() => {
  stopAgentMemory();
  server.close();
  rmSync(b.dir, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`${base}${path}`, { method, headers: { authorization: await auth(OWNER), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe("the box's memory routes once the memory moved", () => {
  test('name the project whose memory moved, so a restore knows where it belongs', async () => {
    const { projects } = (await (await call('GET', '/api/claude/projects')).json()) as { projects: { id: string; memoryMoved?: boolean; hasMemory: boolean }[] };
    expect(projects.find((p) => p.id === PROJECT)).toMatchObject({ memoryMoved: true, hasMemory: true });
    expect(projects.find((p) => p.id === 'other')?.memoryMoved).toBeUndefined();
  });

  test('read the copy, so an export still carries the memory, once', async () => {
    const listing = (await (await call('GET', `/api/claude/memory?project=${PROJECT}`)).json()) as { files: { name: string }[]; index: string | null };
    expect(listing.files.map((f) => f.name)).toEqual(['knowledge/facts/tea.md']);
    expect(listing.index).toBe('- [Tea](knowledge/facts/tea.md)\n');
    const file = (await (await call('GET', `/api/claude/memory/${encodeURIComponent('knowledge/facts/tea.md')}?project=${PROJECT}`)).json()) as { content: string };
    expect(file.content).toBe('# Tea\n');
  });

  test('refuse every write with a plain sentence, and never touch the copy', async () => {
    const write = await call('PUT', `/api/claude/memory/new.md?project=${PROJECT}`, { text: '# New\n' });
    expect(write.status).toBe(409);
    expect(await write.json()).toEqual({ error: MEMORY_ON_METRO });
    const remove = await call('DELETE', `/api/claude/memory/${encodeURIComponent('knowledge/facts/tea.md')}?project=${PROJECT}`);
    expect(remove.status).toBe(409);
    expect(existsSync(join(b.memoryHome, 'notes', 'new.md'))).toBe(false);
    expect(existsSync(join(b.memoryHome, 'notes', 'knowledge', 'facts', 'tea.md'))).toBe(true);
  });

  test('leave the memory of another Claude project as it was', async () => {
    expect((await call('PUT', '/api/claude/memory/kept.md?project=other', { text: '# Kept\n' })).status).toBe(200);
    expect(existsSync(join(b.claude, 'projects', 'other', 'memory', 'kept.md'))).toBe(true);
  });
});
