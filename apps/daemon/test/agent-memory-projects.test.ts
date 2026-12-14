import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { handleClaudeRequest } from '../src/claude/api.js';
import { FakeMemoryApi, memoryBox, memoryDeps, type MemoryBox } from './agent-memory-helper.ts';
import { auth } from './identity-helper.ts';
import { waitFor } from './wait.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';

let b: MemoryBox;
let claude = '';
let server: Server;
let base = '';

async function listen(): Promise<void> {
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const bound = await new Promise<boolean>((resolve) => {
      server.once('error', () => { resolve(false); });
      server.listen(port, '127.0.0.1', () => { resolve(true); });
    });
    if (bound) {
      base = `http://127.0.0.1:${String(port)}`;
      return;
    }
  }
}

beforeAll(async () => {
  b = memoryBox();
  claude = join(b.home, '.claude');
  mkdirSync(join(claude, 'projects', b.project, 'memory'), { recursive: true });
  mkdirSync(join(claude, 'projects', 'other', 'memory'), { recursive: true });
  const api = new FakeMemoryApi();
  api.imported = { imported: 1, refused: [] };
  const memory = startAgentMemory(memoryDeps(b, api), 3_600_000);
  await waitFor(() => memory.moved());
  server = createServer((req, res) => {
    if (handleClaudeRequest(req, res, { dir: () => claude })) return;
    res.writeHead(404).end();
  });
  await listen();
});

afterAll(() => {
  stopAgentMemory();
  server.close();
  rmSync(b.dir, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`${base}${path}`, { method, headers: { authorization: await auth(OWNER), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe("the box's Claude routes once Metro keeps the memory", () => {
  test("name no project: the page knows the agent's home project for an older file by itself", async () => {
    expect((await call('GET', '/api/claude/projects')).status).toBe(404);
  });

  test('have no memory routes: nothing lists, reads, writes or deletes a note on the box', async () => {
    const tea = encodeURIComponent('knowledge/facts/tea.md');
    expect((await call('GET', `/api/claude/memory?project=${b.project}`)).status).toBe(404);
    expect((await call('GET', `/api/claude/memory/${tea}?project=${b.project}`)).status).toBe(404);
    expect((await call('PUT', `/api/claude/memory/new.md?project=other`, { text: '# New\n' })).status).toBe(404);
    expect((await call('DELETE', `/api/claude/memory/${tea}?project=${b.project}`)).status).toBe(404);
    expect(readdirSync(join(claude, 'projects', 'other', 'memory'))).toEqual([]);
  });
});
