import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { CHAT_MCP_HEADER, COMPUTER_MCP_HEADER } from '@metro-labs/core/chat';
import { setKeyMap } from '../src/agents/keys.ts';
import { NO_AGENT_USER } from '../src/computer/tools.ts';
import { createMetroMcp } from '../src/mcp/index.ts';
import { mcpHeaders, openGet, RUNNER } from './mcp-probe.ts';
import { serve, type Served } from './serve.ts';
import { settle } from './wait.ts';

const TOKEN = 'mk_computer_session';
const COMPUTER = ['bash', 'bash_kill', 'bash_output', 'edit_file', 'glob', 'grep', 'read_file', 'web_fetch', 'write_file'];

let server: Served | undefined;
let url = '';

interface Listed {
  name: string;
  inputSchema: { properties?: Record<string, unknown> };
  annotations: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

const rpc = async (headers: Record<string, string>, body: Record<string, unknown>): Promise<{ session: string | null; result: Record<string, unknown> }> => {
  const res = await fetch(url, { method: 'POST', headers: { ...mcpHeaders(), ...headers }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) });
  const text = await res.text();
  const json = text.startsWith('{') ? text : (text.split('\n').find((line) => line.startsWith('data: ')) ?? '').slice('data: '.length);
  return { session: res.headers.get('mcp-session-id'), result: (JSON.parse(json) as { result: Record<string, unknown> }).result };
};

const open = async (headers: Record<string, string>, client = 'probe'): Promise<string> => {
  const { session } = await rpc(headers, { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client, version: '0.0.0' } } });
  if (session === null) throw new Error('no session id');
  return session;
};

const listed = async (session: string, headers: Record<string, string> = {}): Promise<Listed[]> =>
  (await rpc({ ...headers, 'mcp-session-id': session }, { id: 2, method: 'tools/list' })).result.tools as Listed[];

const computerIn = (tools: Listed[]): string[] => tools.filter((tool) => COMPUTER.includes(tool.name)).map((tool) => tool.name).sort();

const call = async (session: string, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> => {
  const { result } = await rpc({ 'mcp-session-id': session }, { id: 3, method: 'tools/call', params: { name, arguments: args } });
  const content = result.content as { text: string }[];
  return { text: content.map((part) => part.text).join('\n'), isError: result.isError === true };
};

beforeAll(async () => {
  setKeyMap([{ key: TOKEN, agentId: 'agent000001' }]);
  const handler = await createMetroMcp();
  handler.startInbound();
  server = await serve((req, res) => {
    handler.httpHandler(req, res).catch(() => undefined);
  });
  url = `${server.base}/mcp?token=${TOKEN}`;
});

afterAll(async () => {
  setKeyMap([]);
  await server?.close();
});

describe('the computer tools on /mcp', () => {
  test('are not listed and are refused like an unknown tool in a session that did not ask for them', async () => {
    const runner = await open({}, RUNNER);
    expect(computerIn(await listed(runner))).toEqual([]);
    for (const name of [...COMPUTER, 'apply_patch']) expect(await call(runner, name, { command: 'ls', path: 'x' })).toEqual({ text: `unknown tool: ${name}`, isError: true });
  });

  test('apply_patch is listed and callable only when the header asks for Codex, and any other value gets the base tools', async () => {
    const base = await open({ [COMPUTER_MCP_HEADER]: '1' }, RUNNER);
    expect((await listed(base)).some((tool) => tool.name === 'apply_patch')).toBe(false);
    expect(await call(base, 'apply_patch', { input: '*** Begin Patch\n*** End Patch' })).toEqual({ text: 'unknown tool: apply_patch', isError: true });
    const codex = await open({ [COMPUTER_MCP_HEADER]: 'codex' }, RUNNER);
    const tools = await listed(codex);
    expect(computerIn(tools)).toEqual(COMPUTER);
    expect(tools.find((tool) => tool.name === 'apply_patch')?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    expect(await call(codex, 'apply_patch', { input: '*** Begin Patch\n*** End Patch' })).toEqual({ text: NO_AGENT_USER, isError: true });
  });

  test('are listed, loaded and callable in a session whose initialize carried the header, and still never run without an agent user', async () => {
    const session = await open({ [COMPUTER_MCP_HEADER]: '1' }, RUNNER);
    const tools = await listed(session);
    expect(computerIn(tools)).toEqual(COMPUTER);
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect(byName.get('read_file')?.annotations).toEqual({ readOnlyHint: true });
    expect(byName.get('bash')?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    expect(byName.get('edit_file')?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    for (const name of ['read_file', 'glob', 'grep', 'bash_output']) expect(byName.get(name)?.annotations).toEqual({ readOnlyHint: true });
    expect(byName.get('bash_kill')?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true });
    for (const name of COMPUTER) {
      expect(byName.get(name)?._meta).toEqual({ 'anthropic/alwaysLoad': true });
      expect(byName.get(name)?.inputSchema.properties?.approval).toBeUndefined();
    }
    expect(await call(session, 'bash', { command: 'ls' })).toEqual({ text: NO_AGENT_USER, isError: true });
  });

  test('the header on a later request does not turn them on for a session opened without it', async () => {
    const session = await open({}, RUNNER);
    expect(computerIn(await listed(session, { [COMPUTER_MCP_HEADER]: '1' }))).toEqual([]);
  });

  test('a side session and a chat session get them only with the header', async () => {
    const runner = await open({}, RUNNER);
    const stream = await openGet(url, runner);
    await settle(100);
    const side = await open({ [COMPUTER_MCP_HEADER]: '1' });
    expect(side).not.toBe(runner);
    expect(computerIn(await listed(side))).toEqual(COMPUTER);
    expect(computerIn(await listed(await open({})))).toEqual([]);
    const chat = await open({ [CHAT_MCP_HEADER]: '1', [COMPUTER_MCP_HEADER]: '1' });
    expect(computerIn(await listed(chat, { [CHAT_MCP_HEADER]: '1' }))).toEqual(COMPUTER);
    const plainChat = await open({ [CHAT_MCP_HEADER]: '1' });
    expect(computerIn(await listed(plainChat, { [CHAT_MCP_HEADER]: '1' }))).toEqual([]);
    await stream.stop();
  }, 30000);
});
