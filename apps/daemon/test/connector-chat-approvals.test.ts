import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishEvent } from '@metro-labs/core/events';
import type { McpConnectorEvent } from '@metro-labs/http/mcp-server-protocol';
import { setKeyMap } from '../src/agents/keys.ts';
import { setAgentMap } from '../src/agents/map.ts';
import { setApprovalAgent } from '../src/approvals/link.ts';
import { forgetAllPrompts, pendingPrompts } from '../src/approvals/pending.ts';
import { connectorEvent } from '../src/channels/connector-event.ts';
import { forgetLastChat, lastChat, setLastChatFile } from '../src/channels/last-chat.ts';
import { newAgentKey, saveAgentKey } from '../src/connectors/agent-key.ts';
import { createMetroMcp } from '../src/mcp/index.ts';
import { forgetServerApprovals, holdServerApproval } from '../src/mcp/server-approvals.ts';
import { forgetAnnounced, setAnnouncedFile } from '../src/mcp-server/announced.ts';
import { stopMcpServer, watchMcpServer } from '../src/mcp-server/link.ts';
import { makeEmit } from '../src/routes/http.ts';
import { setTrainCallBackend } from '../src/stations/train-call.ts';
import { approvalsCall } from './channel-asks-harness.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { initSession, openGet, type GetStream } from './mcp-probe.ts';
import { AGENT, approval, fakeMcpServer, OWNER, type FakeMcpServer } from './mcp-server-fixture.ts';
import { serve, type Served } from './serve.ts';
import { settle, waitFor } from './wait.ts';

const KEY = 'mk_connector_chat';
const CONNECTOR = 'conn0000001';
const CHAT_LINE = `metro://connector/${AGENT}/${CONNECTOR}/chat/-100777`;

let dir = '';
let fake: FakeMcpServer;
let page: Daemon;
let mcp: Served;
let stream: GetStream;
let trainCalls = 0;
let setLive: (on: boolean) => void = () => undefined;
const before = process.env.METRO_AGENTS_DIR;

const raw = (): string => stream.raw();
const says = (): Record<string, unknown>[] => fake.seen.filter((seen) => seen.path === '/v1/approvals/say').map((seen) => seen.body);

let count = 0;
async function message(over: Partial<McpConnectorEvent>): Promise<void> {
  count += 1;
  const marker = `MARK-${String(count)}-END`;
  publishEvent(connectorEvent({
    id: `event${String(count).padStart(6, '0')}`,
    connector: { id: CONNECTOR, key: 'telegram-bot', name: 'Telegram bot' },
    event: 'message.received',
    timestamp: new Date().toISOString(),
    eventId: marker,
    data: { text: marker },
    sender: '42',
    senderVerified: true,
    ...over,
  }, AGENT));
  await waitFor(() => raw().includes(marker));
}

async function arrives(id: string, over: Parameters<typeof approval>[1] = {}): Promise<void> {
  fake.pending.push(approval(id, over));
  await waitFor(() => pendingPrompts().some((prompt) => prompt.requestId === id));
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-connector-chat-'));
  process.env.METRO_AGENTS_DIR = dir;
  setLastChatFile(join(dir, 'last-chat.json'));
  setAnnouncedFile(join(dir, 'mcp-approvals.json'));
  setKeyMap([{ key: KEY, agentId: AGENT }]);
  setAgentMap({}, { [AGENT]: 'Emma' });
  setApprovalAgent(() => ({ owner: OWNER, agent: AGENT }));
  setTrainCallBackend(() => {
    trainCalls += 1;
    return Promise.resolve({ result: {} });
  });
  const handler = await createMetroMcp({ publish: makeEmit() });
  setLive = handler.setLiveEvents;
  handler.startInbound();
  mcp = await serve((req, res) => {
    handler.httpHandler(req, res).catch(() => undefined);
  });
  const url = `${mcp.base}/mcp?token=${KEY}`;
  stream = await openGet(url, await initSession(url));
  page = await bootDaemon({});
  fake = await fakeMcpServer();
  const key = newAgentKey();
  saveAgentKey(key, { server: AGENT, organization: OWNER, at: new Date().toISOString() }, dir);
  fake.signers.add(key.signingKey);
});

beforeEach(() => {
  fake.seen = [];
  fake.pending = [];
  fake.answers = [];
  fake.reply = (path) => (path === '/v1/approvals/say' ? { status: 200, body: { ok: true } } : null);
  watchMcpServer({ owner: () => OWNER, hold: holdServerApproval }, { METRO_MCP_SERVER_URL: fake.base });
});

afterEach(async () => {
  await stopMcpServer();
  forgetAllPrompts();
  forgetServerApprovals();
});

afterAll(async () => {
  await stream.stop();
  await page.close();
  await fake.close();
  await mcp.close();
  setKeyMap([]);
  setAgentMap({}, {});
  setApprovalAgent(() => ({ owner: null, agent: null }));
  forgetAnnounced();
  forgetLastChat();
  if (before === undefined) Reflect.deleteProperty(process.env, 'METRO_AGENTS_DIR');
  else process.env.METRO_AGENTS_DIR = before;
  rmSync(dir, { recursive: true, force: true });
});

describe('an approval for an agent whose chats are connectors', () => {
  test('only a verified message that names its chat becomes the chat for approval links', async () => {
    await message({});
    expect(lastChat()).toBeUndefined();
    await message({ chat: '-100666', senderVerified: false });
    expect(lastChat()).toBeUndefined();
    await message({ chat: '-100777' });
    expect(lastChat()).toBe(CHAT_LINE);
    expect(JSON.parse(readFileSync(join(dir, 'last-chat.json'), 'utf8'))).toEqual({ version: 1, line: CHAT_LINE });
    await message({ chat: '-100666', senderVerified: false });
    expect(lastChat()).toBe(CHAT_LINE);
  });

  test('the link and the answer go to that chat through mcp.metro.box, never as a text of the box, and the agent is told', async () => {
    await message({ chat: '-100777' });
    await arrives('abcde', { tool: 'send', preview: 'PRIVATE-PREVIEW' });
    await waitFor(() => says().length === 1);
    expect(says()).toEqual([{ id: 'abcde', say: 'asked', tool: 'send', connector: CONNECTOR, chat: '-100777' }]);
    expect((await approvalsCall(page, 'POST', '/abcde', { decision: 'allow' })).status).toBe(200);
    await waitFor(() => says().length === 2);
    expect(says()[1]).toEqual({ id: 'abcde', say: 'approved', connector: CONNECTOR, chat: '-100777' });
    await waitFor(() => raw().includes('Approved: notion.send (abcde)'));
    expect(fake.answers).toEqual([{ id: 'abcde', decision: 'allow' }]);
    expect(trainCalls).toBe(0);
  });

  test('an older mcp.metro.box without the route leaves the approval on the page, and it is still answered and told', async () => {
    await message({ chat: '-100777' });
    fake.reply = null;
    await arrives('bcdef');
    await waitFor(() => says().length >= 1);
    expect((await approvalsCall(page, 'POST', '/bcdef', { decision: 'deny' })).status).toBe(200);
    await waitFor(() => raw().includes('Denied: notion.update_page (bcdef)'));
  });

  test('an access key and paused messages post nothing', async () => {
    await message({ chat: '-100777' });
    await arrives('cdefg', { origin: 'key' });
    setLive(false);
    await arrives('defgh');
    await settle(100);
    setLive(true);
    expect(says()).toEqual([]);
  });
});
