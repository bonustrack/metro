import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { handleClaudeRequest } from '../src/claude/api.js';
import { FakeMemoryApi, KEY, memoryBox, type MemoryBox } from './agent-memory-helper.ts';
import { auth } from './identity-helper.ts';
import { OWNER as ORG } from './org-models-fixture.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';

let b: MemoryBox;
let claude = '';
let served = '';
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
  api.moved = true;
  api.imported = { imported: 1, refused: [] };
  api.put('knowledge/facts/tea.md', '# Tea\n');
  const memory = startAgentMemory({ owner: () => ORG, key: () => KEY, api: api.api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, spacingMs: 0 }, 3_600_000);
  await memory.care();
  served = claude;
  server = createServer((req, res) => {
    if (handleClaudeRequest(req, res, { dir: () => served })) return;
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

describe("the box's Claude projects once Metro keeps the memory", () => {
  test("name the agent's home project as the one whose memory Metro keeps, so a restore of an older file knows which notes are the agent's", async () => {
    const { projects } = (await (await call('GET', '/api/claude/projects')).json()) as { projects: Record<string, unknown>[] };
    expect(projects.find((p) => p.id === b.project)).toMatchObject({ memoryMoved: true });
    expect(projects.find((p) => p.id === 'other')?.memoryMoved).toBeUndefined();
    expect(projects.every((p) => !('hasMemory' in p))).toBe(true);
  });

  test("name the agent's home project even before any transcript made its folder, so a restore on a new box lands the agent's notes", async () => {
    served = join(b.dir, 'fresh-claude');
    mkdirSync(served, { recursive: true });
    try {
      expect(await (await call('GET', '/api/claude/projects')).json()).toEqual({ projects: [], memoryProject: b.project });
    } finally {
      served = claude;
    }
  });

  test('have no memory routes: nothing lists, reads, writes or deletes a note on the box', async () => {
    const tea = encodeURIComponent('knowledge/facts/tea.md');
    expect((await call('GET', `/api/claude/memory?project=${b.project}`)).status).toBe(404);
    expect((await call('GET', `/api/claude/memory/${tea}?project=${b.project}`)).status).toBe(404);
    expect((await call('PUT', `/api/claude/memory/new.md?project=other`, { text: '# New\n' })).status).toBe(405);
    expect((await call('DELETE', `/api/claude/memory/${tea}?project=${b.project}`)).status).toBe(405);
    expect(readdirSync(join(claude, 'projects', 'other', 'memory'))).toEqual([]);
    expect(existsSync(join(b.memoryHome, 'notes', 'knowledge', 'facts', 'tea.md'))).toBe(true);
  });
});
