import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { previewOf } from '../../mcp/src/preview.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { createMetroMcp } from '../src/mcp/index.ts';
import { askedByChat, forgetChatMarks, markChatCalls, serverPreview, setChatMarksFile } from '../src/mcp-server/chat-marks.ts';
import { chatCallAskers, forgetChatCalls, noteChatCall, toolUseOf } from '../src/mcp-server/chat-askers.ts';

const TOKEN = 'mk_chat_marks';
const CALL = { tool: 'gmail.send', arguments: { to: 'a@b.c', subject: 'Hi', body: 'x'.repeat(2_000) } };
const ASKED = { id: 'abcde', connector: 'gmail', tool: 'send', preview: previewOf(CALL.arguments) };
const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';

let server: Server | undefined;
let url = '';
let dir = '';

const toolCall = async (headers: Record<string, string>, toolUse?: string): Promise<void> => {
  const meta = toolUse === undefined ? {} : { _meta: { 'claudecode/toolUseId': toolUse } };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', 'mcp-session-id': crypto.randomUUID(), ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tool_call', arguments: { calls: [CALL] }, ...meta } }),
  });
  await res.text();
};

beforeAll(async () => {
  setKeyMap([{ key: TOKEN, agentId: 'agent000001' }]);
  const handler = await createMetroMcp();
  server = createServer((req, res) => {
    handler.httpHandler(req, res).catch(() => undefined);
  });
  const port = randomInt(10_000, 30_000);
  await new Promise<void>((r) => server?.listen(port, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${String(port)}/mcp?token=${TOKEN}`;
});

afterAll(async () => {
  setKeyMap([]);
  forgetChatMarks();
  if (server) await new Promise<void>((r) => server?.close(() => r()));
});

beforeEach(() => {
  forgetChatMarks();
  forgetChatCalls();
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), 'metro-chat-marks-'));
  setChatMarksFile(join(dir, 'chat-approvals.json'));
});

describe('the calls a metro.box chat makes through tool_call', () => {
  test('are marked before they leave, from the chat client only, with the preview mcp.metro.box writes and the person whose message the call works for', async () => {
    expect(serverPreview(CALL.arguments)).toBe(previewOf(CALL.arguments));
    noteChatCall('toolu_01', [ALICE]);
    await toolCall({}, 'toolu_01');
    expect(askedByChat(ASKED)).toBeNull();
    noteChatCall('toolu_02', [ALICE]);
    await toolCall({ [CHAT_MCP_HEADER]: '1' }, 'toolu_02');
    expect(askedByChat({ ...ASKED, id: 'bcdef', preview: previewOf({ ...CALL.arguments, body: 'other' }) })).toBeNull();
    expect(askedByChat({ ...ASKED, id: 'bcdef', connector: 'gmail-work' })).toBeNull();
    expect(askedByChat(ASKED)).toEqual([ALICE]);
  });

  test('a chat call Metro cannot tie to a person is marked for nobody, never for everyone', async () => {
    await toolCall({ [CHAT_MCP_HEADER]: '1' });
    expect(askedByChat(ASKED)).toEqual([]);
    forgetChatMarks();
    setChatMarksFile(join(dir, 'chat-approvals.json'));
    noteChatCall('toolu_03', []);
    await toolCall({ [CHAT_MCP_HEADER]: '1' }, 'toolu_03');
    expect(askedByChat(ASKED)).toEqual([]);
  });

  test('the same call asked by two people waits for both, and a mark is used once', () => {
    markChatCalls({ calls: [CALL] }, [ALICE]);
    markChatCalls({ calls: [CALL] }, [BOB]);
    expect(askedByChat(ASKED)).toEqual([ALICE, BOB]);
    expect(askedByChat({ ...ASKED, id: 'cdefg' })).toBeNull();
    forgetChatMarks();
    setChatMarksFile(join(dir, 'chat-approvals.json'));
    expect(askedByChat(ASKED)).toEqual([ALICE, BOB]);
    expect(askedByChat({ ...ASKED, id: 'cdefg' })).toBeNull();
  });

  test('a mark waits a few minutes for its approval and survives a restart, an approval is kept a day, and a broken file, an older file or a hostile call names nobody', () => {
    const now = Date.now();
    markChatCalls({ calls: [CALL] }, [ALICE], now);
    forgetChatMarks();
    setChatMarksFile(join(dir, 'chat-approvals.json'), now);
    expect(askedByChat(ASKED, now + 11 * 60_000)).toBeNull();
    markChatCalls({ calls: [CALL] }, [ALICE], now);
    expect(askedByChat(ASKED, now + 9 * 60_000)).toEqual([ALICE]);
    expect(askedByChat(ASKED, now + 23 * 3_600_000)).toEqual([ALICE]);
    expect(askedByChat(ASKED, now + 25 * 3_600_000)).toBeNull();
    forgetChatMarks();
    writeFileSync(join(dir, 'bad.json'), '{"version":1,"marks":{"../x":1,"short":2},"asks":{"ABCDE":1,"abcde":"x"}}');
    setChatMarksFile(join(dir, 'bad.json'));
    expect(askedByChat(ASKED)).toBeNull();
    for (const args of [{}, { calls: 'x' }, { calls: [{ tool: 'no dot' }] }]) markChatCalls(args, [ALICE]);
    expect(askedByChat({ id: 'defgh', connector: 'no', tool: 'dot', preview: '{}' })).toBeNull();
    forgetChatMarks();
    writeFileSync(join(dir, 'old.json'), JSON.stringify({ version: 1, marks: {}, asks: { abcde: Date.now() } }));
    setChatMarksFile(join(dir, 'old.json'));
    expect(askedByChat(ASKED)).toEqual([]);
    forgetChatMarks();
    writeFileSync(join(dir, 'forged.json'), JSON.stringify({ version: 2, marks: {}, asks: { abcde: { at: Date.now(), users: ['../x', 7, ALICE] } } }));
    setChatMarksFile(join(dir, 'forged.json'));
    expect(askedByChat(ASKED)).toEqual([ALICE]);
  });
});

describe('who asked for a chat call', () => {
  test('is the line the chat session wrote before the call, read once; a call that waits for it gets it as soon as it comes', async () => {
    noteChatCall('toolu_10', [ALICE, ALICE]);
    expect(await chatCallAskers('toolu_10')).toEqual([ALICE]);
    expect(await chatCallAskers('toolu_10', 20)).toEqual([]);
    const waiting = chatCallAskers('toolu_11', 2_000);
    noteChatCall('toolu_11', [BOB]);
    expect(await waiting).toEqual([BOB]);
  });

  test('a call with no tool use id, or whose line never comes, is nobody\'s', async () => {
    expect(await chatCallAskers(undefined)).toEqual([]);
    const started = Date.now();
    expect(await chatCallAskers('toolu_12', 30)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(toolUseOf({ 'claudecode/toolUseId': 'toolu_13' })).toBe('toolu_13');
    for (const meta of [undefined, {}, { 'claudecode/toolUseId': 7 }, { 'claudecode/toolUseId': '../x' }, { 'claudecode/toolUseId': 'x'.repeat(200) }]) expect(toolUseOf(meta)).toBeUndefined();
  });
});
