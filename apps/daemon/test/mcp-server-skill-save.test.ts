import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server as HttpServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { mcpServerTools, skillSaveTool, skillTools, type SkillLabel } from '@metro-labs/http/mcp-server-tools';
import { connectorTools, onConnectorToolsChanged, refreshConnectorTools } from '../src/mcp-server/connector-tools.ts';
import { declaredGroup, ungated } from '../src/mcp/tool-catalog.ts';
import { registerToolHandlers, toolSchemaSignature } from '../src/mcp/tool-dispatch.ts';

const TOKEN = `mcp_${'k'.repeat(43)}`;
const SAVED = { content: [{ type: 'text', text: 'Saved the new skill weekly, revision 1.' }], structuredContent: { name: 'weekly', revision: 1 } };
const REFUSED = { content: [{ type: 'text', text: 'The skill report was made by a person on metro.box.' }], isError: true };

interface Fake {
  url: string;
  lists: number;
  calls: Record<string, unknown>[];
  skills: SkillLabel[];
  answer: Record<string, unknown>;
  close: () => Promise<void>;
}

let fake: Fake;
let agents = '';
const saved = { dir: process.env.METRO_AGENTS_DIR, url: process.env.METRO_MCP_SERVER_URL };

const served = (skills: readonly SkillLabel[]): unknown[] => [...mcpServerTools([]), ...skillTools(skills), skillSaveTool()];

function answerOf(made: Fake, body: { method: string; params: Record<string, unknown> }): unknown {
  if (body.method === 'tools/list') {
    made.lists += 1;
    return { tools: served(made.skills) };
  }
  made.calls.push(body.params);
  if (made.answer === SAVED) made.skills = [...made.skills, { name: 'weekly', description: 'Writes the weekly report' }];
  return made.answer;
}

async function fakeServer(): Promise<Fake> {
  const made: Fake = { url: '', lists: 0, calls: [], skills: [], answer: SAVED, close: () => Promise.resolve() };
  const http: HttpServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      const body = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: answerOf(made, body) }));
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

async function session(): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = new Server({ name: 'metro-test', version: '0' }, { capabilities: { tools: {} } });
  registerToolHandlers(server);
  const client = new Client({ name: 'runner', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: () => client.close() };
}

const skillDescription = (): string => connectorTools().find((tool) => tool.name === 'skill')?.description ?? '';

const SAVE_CALL = { name: 'skill_save', arguments: { name: 'weekly', files: [{ path: 'SKILL.md', text: '---\nname: weekly\n---\n' }] } };

beforeAll(async () => {
  fake = await fakeServer();
  agents = mkdtempSync(join(tmpdir(), 'metro-skill-save-'));
  writeFileSync(join(agents, 'mcp-token'), `${TOKEN}\n`);
  process.env.METRO_AGENTS_DIR = agents;
  process.env.METRO_MCP_SERVER_URL = fake.url;
});

beforeEach(async () => {
  fake.skills = [{ name: 'report', description: 'Writes the report' }];
  fake.calls.length = 0;
  fake.answer = SAVED;
  await refreshConnectorTools({ url: fake.url, token: TOKEN });
  fake.lists = 0;
});

afterAll(async () => {
  fake.skills = [];
  await refreshConnectorTools({ url: fake.url, token: TOKEN });
  await fake.close();
  rmSync(agents, { recursive: true, force: true });
  if (saved.dir === undefined) delete process.env.METRO_AGENTS_DIR;
  else process.env.METRO_AGENTS_DIR = saved.dir;
  if (saved.url === undefined) delete process.env.METRO_MCP_SERVER_URL;
  else process.env.METRO_MCP_SERVER_URL = saved.url;
});

describe('skill_save on the box', () => {
  test('is forwarded as served: a write that is not destructive, ungated, with no approval field', () => {
    expect(connectorTools().map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'skill', 'skill_file', 'skill_save']);
    expect(declaredGroup('skill_save')).toBe('write');
    expect(ungated('skill_save')).toBe(true);
    expect(connectorTools().find((tool) => tool.name === 'skill_save')?.inputSchema).toEqual(skillSaveTool().inputSchema);
  });

  test('a save that worked reads the tool list again before it answers, so every session gets the new skill in the skill tool', async () => {
    const before = toolSchemaSignature();
    let told = 0;
    const stop = onConnectorToolsChanged(() => { told += 1; });
    const runner = await session();
    try {
      expect(skillDescription()).not.toContain('weekly');
      const answer = await runner.client.callTool(SAVE_CALL);
      expect(answer.structuredContent).toEqual(SAVED.structuredContent);
      expect(fake.calls).toEqual([SAVE_CALL]);
      expect(fake.lists).toBe(1);
      expect(skillDescription()).toContain('weekly: Writes the weekly report');
      expect(told).toBe(1);
      expect(toolSchemaSignature()).not.toBe(before);
    } finally {
      stop();
      await runner.close();
    }
  });

  test('a refused save reads nothing again and answers the refusal as it came', async () => {
    fake.answer = REFUSED;
    const runner = await session();
    try {
      expect(await runner.client.callTool(SAVE_CALL)).toMatchObject(REFUSED);
      expect(fake.lists).toBe(0);
      expect(skillDescription()).not.toContain('weekly');
    } finally {
      await runner.close();
    }
  });
});
