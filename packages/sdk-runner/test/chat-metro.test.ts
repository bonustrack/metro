import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ToolListChangedNotificationSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { chatMetro, type ChatMetro } from '../src/chat-metro.ts';
import { runnerConfig } from '../src/config.ts';

const KEY = 'mk_chat_link_test';
const PORT = 10000 + Math.floor(Math.random() * 19000);
const CHAT_INSTRUCTIONS = "Metro's tools, as a chat's side session serves them.";
const NEEDS_APPROVAL = { content: [{ type: 'text', text: 'needs_approval: abcde' }], structuredContent: { status: 'needs_approval', approval: 'abcde' }, isError: false };

const tools: Tool[] = [
  { name: 'send', description: 'Post to a chat network.', inputSchema: { type: 'object', properties: { line: { type: 'string' }, approval: { type: 'string' } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'memory', description: 'Read and change memory.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false }, _meta: { 'box.metro/forward': true, 'anthropic/alwaysLoad': true } },
  { name: 'skill_save', description: 'Save a skill.', inputSchema: { type: 'object' }, _meta: { 'box.metro/forward': true } },
];

let http: HttpServer;
let metro: ChatMetro;
const requests: { chat: string | undefined; stream: string | undefined; computer: string | undefined; bearer: boolean; method: string }[] = [];
const clients: string[] = [];
const calls: unknown[] = [];

function sideSession(): Server {
  const server = new Server({ name: 'metro', version: '0' }, { capabilities: { tools: {} }, instructions: CHAT_INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    calls.push(request.params);
    if (request.params.name !== 'skill_save') return NEEDS_APPROVAL;
    tools.push({ name: 'saved_skill_tool', inputSchema: { type: 'object' } });
    await extra.sendNotification({ method: 'notifications/tools/list_changed' });
    return { content: [{ type: 'text', text: 'saved' }] };
  });
  server.oninitialized = (): void => { clients.push(server.getClientVersion()?.name ?? ''); };
  return server;
}

const body = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString('utf8'));
};

beforeAll(async () => {
  const transports = new Map<string, StreamableHTTPServerTransport>();
  http = createServer((req, res) => {
    const chat = req.headers['x-metro-chat'];
    const stream = req.headers['x-metro-turn-stream'];
    const computer = req.headers['x-metro-computer'];
    requests.push({ chat: typeof chat === 'string' ? chat : undefined, stream: typeof stream === 'string' ? stream : undefined, computer: typeof computer === 'string' ? computer : undefined, bearer: req.headers.authorization === `Bearer ${KEY}`, method: req.method ?? '' });
    if (req.method === 'GET') {
      res.writeHead(405).end();
      return;
    }
    (async () => {
      const id = req.headers['mcp-session-id'];
      let transport = typeof id === 'string' ? transports.get(id) : undefined;
      if (transport === undefined) {
        const made = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: (sid) => { transports.set(sid, made); } });
        await sideSession().connect(made);
        transport = made;
      }
      await transport.handleRequest(req, res, req.method === 'POST' ? await body(req) : undefined);
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((resolve) => http.listen(PORT, '127.0.0.1', () => resolve()));
  metro = await chatMetro(runnerConfig({ METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(PORT)}/mcp`, METRO_AGENT_KEY: KEY, HOME: '/home/agent' }, '/'), 'strm0000001');
});

afterAll(() => {
  metro.close();
  http.close();
});

async function session(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'claude', version: '0' });
  await Promise.all([metro.tools.config.instance.connect(a), client.connect(b)]);
  return client;
}

test("a chat reaches Metro as a chat client, and its session sees exactly the side session's instructions and tools", async () => {
  const client = await session();
  expect(metro.tools.config).toMatchObject({ type: 'sdk', name: 'metro' });
  expect(client.getInstructions()).toBe(CHAT_INSTRUCTIONS);
  expect((await client.listTools()).tools).toEqual(tools);
  expect(clients).toEqual(['metro-chat']);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((request) => request.chat === '1' && request.stream === 'strm0000001' && request.bearer)).toBe(true);
  await client.close();
});

test('a chat in the runner asks for the computer on every request, and calls a tool straight through the link', async () => {
  const before = requests.length;
  const runner = await chatMetro(runnerConfig({ METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(PORT)}/mcp`, METRO_AGENT_KEY: KEY, HOME: '/home/runner', METRO_RUNNER_COMPUTER: 'base' }, '/'), 'strm0000002');
  expect(await runner.call('send', { line: 'metro://xmtp/a/b' })).toEqual(NEEDS_APPROVAL);
  runner.close();
  const mine = requests.slice(before);
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.every((request) => request.computer === 'base' && request.stream === 'strm0000002')).toBe(true);
  expect(requests.slice(0, before).every((request) => request.computer === undefined)).toBe(true);
});

test("a call carries Claude Code's tool use id and the approval to Metro, and Metro's answer comes back as it is", async () => {
  const client = await session();
  const params = { name: 'send', arguments: { line: 'metro://xmtp/a/b', approval: 'abcde' }, _meta: { 'claudecode/toolUseId': 'toolu_01' } };
  expect(await client.callTool(params)).toEqual(NEEDS_APPROVAL);
  expect(calls.at(-1)).toEqual(params);
  await client.close();
});

test('a tool list change Metro announces reaches the session, which reads the list again', async () => {
  const client = await session();
  let changed = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed += 1; });
  await client.callTool({ name: 'skill_save', arguments: {} });
  for (let i = 0; i < 100 && changed === 0; i += 1) await Bun.sleep(10);
  expect(changed).toBe(1);
  expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('saved_skill_tool');
  await client.close();
});

test('closing the link twice is harmless', () => {
  metro.close();
  expect(() => { metro.close(); }).not.toThrow();
});
