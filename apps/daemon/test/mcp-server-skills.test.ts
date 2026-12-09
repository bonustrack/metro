import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createServer, type Server as HttpServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { log } from '@metro-labs/core/log';
import { mcpServerTools, skillTools } from '@metro-labs/http/mcp-server-tools';
import { connectorTools, refreshConnectorTools } from '../src/mcp-server/connector-tools.ts';
import { declaredGroup, UNGATED } from '../src/mcp/tool-catalog.ts';
import { registerToolHandlers, toolList } from '../src/mcp/tool-dispatch.ts';

const TOKEN = `mcp_${'s'.repeat(43)}`;

interface Fake {
  url: string;
  calls: Record<string, unknown>[];
  tools: unknown[];
  close: () => Promise<void>;
}

let fake: Fake;
let agents = '';
const saved = { dir: process.env.METRO_AGENTS_DIR, url: process.env.METRO_MCP_SERVER_URL };

async function fakeServer(): Promise<Fake> {
  const made: Fake = { url: '', calls: [], tools: [], close: () => Promise.resolve() };
  const http: HttpServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      const body = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> };
      if (body.method === 'tools/call') made.calls.push(body.params);
      const result = body.method === 'tools/list' ? { tools: made.tools } : { content: [{ type: 'text', text: 'Skill report, revision 2, from metro.box.' }] };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
    });
  });
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const bound = await new Promise<boolean>((resolve) => {
      http.once('error', () => resolve(false));
      http.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (bound) {
      made.url = `http://127.0.0.1:${String(port)}`;
      break;
    }
  }
  made.close = () => new Promise((resolve) => { http.close(() => resolve()); });
  return made;
}

const served = (skills: boolean): unknown[] => [...mcpServerTools([{ key: 'notion', name: 'Notion' }]), ...(skills ? skillTools([{ name: 'report', description: 'Writes the weekly report' }]) : [])];
const deps = (): { url: string; token: string } => ({ url: fake.url, token: TOKEN });

async function session(chat: boolean): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = new Server({ name: 'metro-test', version: '0' }, { capabilities: { tools: {} } });
  registerToolHandlers(server, undefined, { chat });
  const client = new Client({ name: chat ? 'chat' : 'runner', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: () => client.close() };
}

beforeAll(async () => {
  fake = await fakeServer();
  agents = mkdtempSync(join(tmpdir(), 'metro-skill-tools-'));
  writeFileSync(join(agents, 'mcp-token'), `${TOKEN}\n`);
  process.env.METRO_AGENTS_DIR = agents;
  process.env.METRO_MCP_SERVER_URL = fake.url;
});

beforeEach(() => {
  fake.calls.length = 0;
});

afterAll(async () => {
  fake.tools = served(false);
  await refreshConnectorTools(deps());
  await fake.close();
  rmSync(agents, { recursive: true, force: true });
  if (saved.dir === undefined) delete process.env.METRO_AGENTS_DIR;
  else process.env.METRO_AGENTS_DIR = saved.dir;
  if (saved.url === undefined) delete process.env.METRO_MCP_SERVER_URL;
  else process.env.METRO_MCP_SERVER_URL = saved.url;
});

describe('the skill tools mcp.metro.box serves', () => {
  test('are listed only while the server lists them, with its description and _meta, read-only and ungated', async () => {
    fake.tools = served(true);
    expect(await refreshConnectorTools(deps())).toBe(true);
    expect(connectorTools().map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'skill', 'skill_file']);
    const byName = new Map(toolList().tools.map((tool) => [tool.name, tool]));
    expect(byName.get('skill')?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    expect(byName.get('skill')?.description).toContain('report: Writes the weekly report');
    expect(byName.get('skill_file')?._meta).toBeUndefined();
    expect(byName.get('tool_search')?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    for (const name of ['skill', 'skill_file']) {
      expect(declaredGroup(name)).toBe('read');
      expect(UNGATED.has(name)).toBe(true);
      expect(Object.keys(byName.get(name)?.inputSchema.properties as object)).not.toContain('approval');
      expect(byName.get(name)?.annotations).toMatchObject({ readOnlyHint: true });
    }
    fake.tools = served(false);
    expect(await refreshConnectorTools(deps())).toBe(true);
    expect(toolList().tools.some((tool) => tool.name === 'skill' || tool.name === 'skill_file')).toBe(false);
  });

  test('a call goes to mcp.metro.box with the thread the runner named, and who asked, and nothing of it is logged', async () => {
    fake.tools = served(true);
    await refreshConnectorTools(deps());
    const logs = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')];
    const runner = await session(false);
    try {
      const answer = await runner.client.callTool({ name: 'skill', arguments: { name: 'report', arguments: 'private words' }, _meta: { 'claudecode/toolUseId': 'toolu_1', 'box.metro/thread': 'worker' } });
      expect(answer.content).toEqual([{ type: 'text', text: 'Skill report, revision 2, from metro.box.' }]);
      await runner.client.callTool({ name: 'skill', arguments: { name: 'report' }, _meta: { 'box.metro/thread': 'chat', 'box.metro/by': 'person' } });
      await runner.client.callTool({ name: 'skill_file', arguments: { name: 'report', path: 'a.md' } });
      expect(fake.calls).toEqual([
        { name: 'skill', arguments: { name: 'report', arguments: 'private words' }, _meta: { 'box.metro/thread': 'worker', 'box.metro/by': 'model' } },
        { name: 'skill', arguments: { name: 'report' }, _meta: { 'box.metro/by': 'person' } },
        { name: 'skill_file', arguments: { name: 'report', path: 'a.md' }, _meta: { 'box.metro/by': 'model' } },
      ]);
      const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
      for (const secret of [TOKEN, 'private words', 'Skill report']) expect(logged).not.toContain(secret);
    } finally {
      for (const spy of logs) spy.mockRestore();
      await runner.close();
    }
  });

  test('a metro.box chat is always the chat thread', async () => {
    fake.tools = served(true);
    await refreshConnectorTools(deps());
    const chat = await session(true);
    try {
      await chat.client.callTool({ name: 'skill', arguments: { name: 'report' }, _meta: { 'box.metro/thread': 'main', 'box.metro/by': 'person' } });
      await chat.client.callTool({ name: 'skill', arguments: { name: 'report' } });
      expect(fake.calls.map((call) => call._meta)).toEqual([
        { 'box.metro/thread': 'chat', 'box.metro/by': 'person', 'box.metro/chat': { users: [] } },
        { 'box.metro/thread': 'chat', 'box.metro/by': 'model', 'box.metro/chat': { users: [] } },
      ]);
    } finally {
      await chat.close();
    }
  });

  test('an agent with no skills has no skill tool: a call is refused on the box and never reaches mcp.metro.box', async () => {
    fake.tools = served(false);
    await refreshConnectorTools(deps());
    const runner = await session(false);
    try {
      const answer = await runner.client.callTool({ name: 'skill', arguments: { name: 'report' } });
      expect(answer).toMatchObject({ isError: true, content: [{ type: 'text', text: 'unknown tool: skill' }] });
      expect(fake.calls).toEqual([]);
    } finally {
      await runner.close();
    }
  });
});
