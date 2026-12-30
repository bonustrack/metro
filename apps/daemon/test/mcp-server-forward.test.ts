import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { mcpServerTools, memoryTool } from '@metro-labs/http/mcp-server-tools';
import { startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { OLD_MEMORY_LEFT } from '../src/agent-memory/old-memory.ts';
import { forgetChatCalls, noteChatCall } from '../src/mcp-server/chat-askers.ts';
import { connectorTools, FORWARD_MAX, forwardedGroup, refreshConnectorTools } from '../src/mcp-server/connector-tools.ts';
import { OLD_MEMORY_TOOL } from '../src/mcp/forward-tools.ts';
import { declaredGroup, ungated } from '../src/mcp/tool-catalog.ts';
import { toolList, toolSchemaSignature } from '../src/mcp/tool-dispatch.ts';
import { FakeMemoryApi, memoryBox, memoryDeps } from './agent-memory-helper.ts';
import { keepEnv } from './env.ts';
import { toolSession as session } from './mcp-server-fixture.ts';
import { serveRpc } from './serve.ts';
import { answerSkills, SKILL_METHODS, skillFile, type FakeSkill } from './skills-server.ts';

const TOKEN = `mcp_${'f'.repeat(43)}`;
const FORWARD = { 'box.metro/forward': true };

interface Fake {
  url: string;
  calls: Record<string, unknown>[];
  tools: unknown[];
  skills: FakeSkill[];
  close: () => Promise<void>;
}

let fake: Fake;
let agents = '';
const restoreEnv = keepEnv('METRO_AGENTS_DIR', 'METRO_MCP_SERVER_URL');

async function fakeServer(): Promise<Fake> {
  const made: Fake = { url: '', calls: [], tools: [], skills: [], close: () => Promise.resolve() };
  const http = await serveRpc((body) => {
    if (SKILL_METHODS.has(body.method)) {
      if (body.method === 'resources/read') made.calls.push({ name: body.params.uri, _meta: body.params._meta });
      return answerSkills(made.skills, body);
    }
    if (body.method === 'tools/call') made.calls.push(body.params);
    return { result: body.method === 'tools/list' ? { tools: made.tools } : { content: [{ type: 'text', text: "Here's the content of /memories/MEMORY.md (revision 3) with line numbers:" }] } };
  });
  made.url = http.base;
  made.close = http.close;
  return made;
}

const marked = (name: string, annotations: Record<string, unknown> = {}): Record<string, unknown> => ({ name, description: `${name} from metro.box`, inputSchema: { type: 'object' }, annotations, _meta: FORWARD });
const listConnectors = { name: 'list_connectors', description: 'Lists connectors', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } };
const served = (...extra: unknown[]): unknown[] => [...mcpServerTools([{ key: 'notion', name: 'Notion' }]), listConnectors, ...extra];
const deps = (): { url: string; token: string } => ({ url: fake.url, token: TOKEN });
const names = (): string[] => connectorTools().map((tool) => tool.name);

beforeAll(async () => {
  fake = await fakeServer();
  agents = mkdtempSync(join(tmpdir(), 'metro-forward-'));
  writeFileSync(join(agents, 'mcp-token'), `${TOKEN}\n`);
  process.env.METRO_AGENTS_DIR = agents;
  process.env.METRO_MCP_SERVER_URL = fake.url;
});

beforeEach(async () => {
  fake.calls.length = 0;
  fake.tools = served(memoryTool());
  await refreshConnectorTools(deps());
});

afterEach(() => {
  stopAgentMemory();
});

afterAll(async () => {
  fake.tools = served();
  await refreshConnectorTools(deps());
  await fake.close();
  rmSync(agents, { recursive: true, force: true });
  restoreEnv();
});

describe('tools mcp.metro.box marks for the box to forward', () => {
  test('are listed as served, grouped by their annotations, ungated and with no approval field; an unmarked tool never is', async () => {
    fake.tools = served(memoryTool(), marked('notes_read', { readOnlyHint: true }), marked('wipe', { destructiveHint: true }));
    expect(await refreshConnectorTools(deps())).toBe(true);
    expect(names()).toEqual(['tool_search', 'tool_call', 'memory', 'notes_read', 'wipe']);
    const memory = toolList().tools.find((tool) => tool.name === 'memory');
    expect(memory).toMatchObject({ description: memoryTool().description, inputSchema: memoryTool().inputSchema, annotations: memoryTool().annotations, _meta: memoryTool()._meta });
    expect(toolList().tools.find((tool) => tool.name === 'wipe')?.inputSchema).toEqual({ type: 'object' });
    expect(toolList().tools.find((tool) => tool.name === 'tool_search')?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    expect([declaredGroup('memory'), declaredGroup('notes_read'), declaredGroup('wipe')]).toEqual(['write', 'read', 'write']);
    expect([forwardedGroup('memory'), forwardedGroup('wipe')]).toEqual([{ group: 'write' }, { group: 'write', destructive: true }]);
    for (const name of ['memory', 'notes_read', 'wipe']) expect(ungated(name)).toBe(true);
    expect(toolList().tools.some((tool) => tool.name === 'list_connectors')).toBe(false);
    expect(declaredGroup('list_connectors')).toBeUndefined();
  });

  test('take a name of 1 to 32 lowercase letters, digits or underscores that no metro tool has, 8 at most, and a clash warns once and keeps the local tool', async () => {
    const warn = spyOn(log, 'warn');
    try {
      const many = Array.from({ length: 10 }, (_, i) => marked(`extra_${String(i)}`));
      fake.tools = served(marked('Bad-Name'), marked('x'.repeat(33)), marked('send'), marked('tool_call'), ...many);
      await refreshConnectorTools(deps());
      expect(names()).toEqual(['tool_search', 'tool_call', ...many.slice(0, FORWARD_MAX).map((tool) => String(tool.name))]);
      expect(toolList().tools.filter((tool) => tool.name === 'send')).toHaveLength(1);
      expect(toolList().tools.find((tool) => tool.name === 'send')?.description).not.toBe('send from metro.box');
      fake.tools = served(marked('send'), memoryTool());
      await refreshConnectorTools(deps());
      expect(warn.mock.calls.filter((call) => String(call[1]).includes('keeps its own tool'))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  test('leave the list when the server stops listing them, and a call then is refused on the box', async () => {
    const before = toolSchemaSignature();
    fake.tools = served();
    expect(await refreshConnectorTools(deps())).toBe(true);
    expect(toolSchemaSignature()).not.toBe(before);
    expect(names()).toEqual(['tool_search', 'tool_call']);
    const runner = await session(false);
    try {
      expect(await runner.client.callTool({ name: 'memory', arguments: { command: 'view', path: '/memories' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'unknown tool: memory' }] });
      expect(fake.calls).toEqual([]);
    } finally {
      await runner.close();
    }
  });
});

describe('a forwarded call', () => {
  test('goes to mcp.metro.box with the thread the runner named and nothing else of the caller\'s _meta, and nothing of it is logged', async () => {
    const logs = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')];
    const runner = await session(false);
    try {
      const answer = await runner.client.callTool({ name: 'memory', arguments: { command: 'view', path: '/memories/private.md' }, _meta: { 'claudecode/toolUseId': 'toolu_1', 'box.metro/thread': 'worker', 'box.metro/writer': 'routine', 'box.metro/by': 'person' } });
      expect(answer.content).toEqual([{ type: 'text', text: "Here's the content of /memories/MEMORY.md (revision 3) with line numbers:" }]);
      await runner.client.callTool({ name: 'memory', arguments: { command: 'search', query: 'tea' }, _meta: { 'box.metro/thread': 'chat' } });
      expect(fake.calls).toEqual([
        { name: 'memory', arguments: { command: 'view', path: '/memories/private.md' }, _meta: { 'box.metro/thread': 'worker' } },
        { name: 'memory', arguments: { command: 'search', query: 'tea' } },
      ]);
      const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
      for (const secret of [TOKEN, 'private.md', 'revision 3']) expect(logged).not.toContain(secret);
    } finally {
      for (const spy of logs) spy.mockRestore();
      await runner.close();
    }
  });

  test('from a metro.box chat is always the chat thread', async () => {
    const chat = await session(true);
    try {
      await chat.client.callTool({ name: 'memory', arguments: { command: 'view', path: '/memories' }, _meta: { 'box.metro/thread': 'main' } });
      expect(fake.calls.map((call) => call._meta)).toEqual([{ 'box.metro/thread': 'chat', 'box.metro/chat': { users: [] } }]);
    } finally {
      await chat.close();
    }
  });

  test('from a metro.box chat names the people its message works for on tool_search, skill, skill_file and memory; the agent session names nobody', async () => {
    fake.tools = served(memoryTool());
    fake.skills = [{ name: 'deploy', files: { 'SKILL.md': skillFile('deploy', 'Deploys'), 'run.sh': 'echo\n' } }];
    await refreshConnectorTools(deps());
    const calls = [
      { name: 'tool_search', arguments: { query: 'notion' } },
      { name: 'skill', arguments: { name: 'deploy' } },
      { name: 'skill_file', arguments: { name: 'deploy', path: 'run.sh' } },
      { name: 'memory', arguments: { command: 'view', path: '/memories' } },
    ];
    const reached = ['tool_search', 'skill://deploy/SKILL.md', 'skill://deploy/run.sh', 'memory'];
    const chat = await session(true);
    const runner = await session(false);
    try {
      for (const [i, call] of calls.entries()) {
        noteChatCall(`toolu_chat_${String(i)}`, ['user_01ALICE']);
        await chat.client.callTool({ ...call, _meta: { 'claudecode/toolUseId': `toolu_chat_${String(i)}` } });
      }
      const fromChat = fake.calls.splice(0);
      expect(fromChat.map((call) => call.name)).toEqual(reached);
      for (const call of fromChat) expect(call._meta).toMatchObject({ 'box.metro/chat': { users: ['user_01ALICE'] } });
      for (const [i, call] of calls.entries()) {
        noteChatCall(`toolu_own_${String(i)}`, ['user_01ALICE']);
        await runner.client.callTool({ ...call, _meta: { 'claudecode/toolUseId': `toolu_own_${String(i)}` } });
      }
      expect(fake.calls.map((call) => call.name)).toEqual(reached);
      for (const call of fake.calls) expect(JSON.stringify(call._meta ?? {})).not.toContain('box.metro/chat');
    } finally {
      fake.skills = [];
      forgetChatCalls();
      await chat.close();
      await runner.close();
    }
  });

  test('to an old memory tool answers an error naming the memory tool, and nothing reaches mcp.metro.box', async () => {
    const runner = await session(false);
    try {
      for (const name of ['memory_write', 'memory_edit', 'memory_delete', 'memory_move'])
        expect(await runner.client.callTool({ name, arguments: { path: 'a.md', text: 'x' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: OLD_MEMORY_TOOL }] });
      expect(OLD_MEMORY_TOOL).toContain('mcp__metro__memory');
      expect(fake.calls).toEqual([]);
    } finally {
      await runner.close();
    }
  });

  test('to memory, on a box still holding its old memory folder, says so and never reaches mcp.metro.box', async () => {
    const b = memoryBox();
    try {
      const old = join(b.claude, 'projects', b.project, 'memory');
      mkdirSync(old, { recursive: true });
      writeFileSync(join(old, 'MEMORY.md'), '- index\n');
      const memory = startAgentMemory(memoryDeps(b, new FakeMemoryApi()), 3_600_000);
      for (let i = 0; i < 100 && !memory.held(); i += 1) await Bun.sleep(10);
      const runner = await session(false);
      try {
        expect(await runner.client.callTool({ name: 'memory', arguments: { command: 'view', path: '/memories' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: OLD_MEMORY_LEFT }] });
        expect(fake.calls).toEqual([]);
      } finally {
        await runner.close();
      }
    } finally {
      rmSync(b.dir, { recursive: true, force: true });
    }
  });
});

test('a private chat reads memory and never changes it', async () => {
  const chat = await session(true, true);
  for (const command of ['create', 'str_replace', 'insert', 'delete', 'rename', 'CREATE', undefined]) {
    const refused = await chat.client.callTool({ name: 'memory', arguments: { command, path: '/memories/a.md' } });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('memory is read-only here');
  }
  expect(fake.calls).toEqual([]);
  for (const command of ['view', 'search']) await chat.client.callTool({ name: 'memory', arguments: { command, path: '/memories/MEMORY.md' } });
  expect(fake.calls).toHaveLength(2);
  await chat.close();
});
