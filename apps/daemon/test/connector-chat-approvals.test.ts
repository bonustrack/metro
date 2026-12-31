import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { publishEvent } from '@metro-labs/core/events';
import type { McpConnectorEvent } from '@metro-labs/http/mcp-server-protocol';
import { connectorEvent } from '../src/channels/connector-event.ts';
import { lastChat } from '../src/channels/last-chat.ts';
import { asked, ChatsRig, LINE, told } from './chats-rig.ts';
import { CONNECTOR_ID } from './mcp-probe.ts';
import { AGENT } from './mcp-server-fixture.ts';
import { settle, waitFor } from './wait.ts';

const rig = new ChatsRig();

let count = 0;
async function message(over: Partial<McpConnectorEvent>): Promise<void> {
  count += 1;
  const marker = `MARK-${String(count)}-END`;
  publishEvent(connectorEvent({
    id: `event${String(count).padStart(6, '0')}`,
    connector: { id: CONNECTOR_ID, key: 'telegram-bot', name: 'Telegram bot' },
    event: 'message.received',
    timestamp: new Date().toISOString(),
    eventId: marker,
    data: { text: marker },
    sender: '42',
    senderVerified: true,
    ...over,
  }, AGENT));
  await waitFor(() => rig.raw().includes(marker));
}

beforeAll(() => rig.start());
beforeEach(() => {
  rig.reset();
});
afterEach(() => rig.unlink());
afterAll(() => rig.stop());

describe('an approval for an agent whose chats are connectors', () => {
  test('only a verified message that names its chat becomes the chat for approval links', async () => {
    await message({});
    expect(lastChat()).toBeUndefined();
    await message({ chat: '-100666', senderVerified: false });
    expect(lastChat()).toBeUndefined();
    await message({ chat: '-100777' });
    expect(lastChat()).toBe(LINE);
    expect(JSON.parse(readFileSync(rig.lastChatFile, 'utf8'))).toEqual({ version: 1, line: LINE });
    await message({ chat: '-100666', senderVerified: false });
    expect(lastChat()).toBe(LINE);
  });

  test('the link and the answer go to that chat through mcp.metro.box, never as a text of the daemon, and the agent is told', async () => {
    await message({ chat: '-100777' });
    await rig.arrives('abcde', { tool: 'send', preview: 'PRIVATE-PREVIEW' });
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('abcde', LINE, 'send')]);
    expect(await rig.answer('abcde', 'allow')).toBe(200);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()[1]).toEqual(told('abcde', 'approved'));
    await waitFor(() => rig.raw().includes('Approved: notion.send (abcde)'));
    expect(rig.fake.answers).toEqual([{ id: 'abcde', decision: 'allow' }]);
  });

  test('an older mcp.metro.box without the route leaves the approval on the page, and it is still answered and told', async () => {
    await message({ chat: '-100777' });
    rig.fake.reply = (path) => (path === '/v1/approvals/say' ? { status: 404, body: { error: 'not found' } } : null);
    await rig.arrives('bcdef');
    await waitFor(() => rig.says().length >= 1);
    expect(await rig.answer('bcdef', 'deny')).toBe(200);
    await waitFor(() => rig.raw().includes('Denied: notion.update_page (bcdef)'));
  });

  test('an access key and paused messages post nothing', async () => {
    await message({ chat: '-100777' });
    await rig.arrives('cdefg', { origin: 'key' });
    rig.live(false);
    await rig.arrives('defgh');
    await settle(100);
    rig.live(true);
    expect(rig.says()).toEqual([]);
  });
});
