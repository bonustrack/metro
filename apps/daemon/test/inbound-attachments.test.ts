import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { InboundRelay } from '../src/channels/inbound.js';

const LINE = 'metro://xmtp/account/chat';
const FROM = 'metro://xmtp/account/user/sender';
const ATTACH_TIMEOUT_MS = 15_000;
const cleanups: (() => void)[] = [];

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  try {
    for (const cleanup of cleanups.splice(0)) cleanup();
  } finally {
    jest.useRealTimers();
  }
});

function fixture() {
  const notifs: { method: string; params?: Record<string, unknown> }[] = [];
  const mcp = new Server({ name: 'inbound-test', version: '1' });
  mcp.notification = (note) => {
    notifs.push(note);
    return Promise.resolve();
  };
  const relay = new InboundRelay({ mcp, log: () => undefined, getStations: () => new Set(['xmtp']), senderAllowed: () => true });
  cleanups.push(() => { relay.dropPending(); });
  return {
    relay, notifs,
    meta: (index = 0) => notifs[index]?.params?.meta,
    content: (index = 0) => String(notifs[index]?.params?.content),
  };
}

function message(names = ['report.pdf']): Record<string, unknown> {
  return {
    id: 'original-event', event: { type: 'msg' }, station: 'xmtp',
    line: LINE, from: FROM, senderVerified: true,
    ts: new Date().toISOString(), messageId: 'original-message',
    lineName: 'The chat', fromName: 'Sender', fromDisplayName: 'Sender display',
    text: 'Please read this', replyTo: 'earlier-message', isPrivate: true,
    payload: { attachments: names.map((name) => ({ name })) },
  };
}

function attachment(failed = false, index = 0): Record<string, unknown> {
  return {
    id: `attachment-event-${index}`, event: { type: 'msg' }, station: 'xmtp',
    line: LINE, from: 'metro://user', messageId: `attachment-message-${index}`,
    ts: new Date().toISOString(),
    payload: {
      contentType: failed ? 'attachmentFailed' : 'attachmentSaved',
      attachmentFor: 'original-event', index, name: 'report.pdf', mime: 'application/pdf',
      ...(failed ? { reason: 'download refused' } : {
        attachmentPath: '/tmp/metro-inbound-test-no-file/report.pdf',
        url: 'https://files.test/report.pdf',
      }),
    },
  };
}

type Delivery = 'saved' | 'failed' | 'timeout';
const DELIVERIES: Delivery[] = ['saved', 'failed', 'timeout'];
async function deliver(relay: InboundRelay, mode: Delivery): Promise<void> {
  if (mode === 'timeout') jest.advanceTimersByTime(ATTACH_TIMEOUT_MS + 1);
  else await relay.handleEvent(attachment(mode === 'failed'));
}

describe('a message with attachments', () => {
  for (const mode of DELIVERIES) {
    test(`${mode} keeps the sender and the text of the original message, once`, async () => {
      const f = fixture();
      await f.relay.handleEvent(message());
      expect(f.notifs).toHaveLength(0);
      await deliver(f.relay, mode);
      expect(f.notifs).toHaveLength(1);
      expect(f.meta()).toMatchObject({
        line: LINE, from: FROM, station: 'xmtp',
        message_id: 'original-message', from_name: 'Sender', line_name: 'The chat',
        from_display_name: 'Sender display', addressed: 'direct', reply_to: 'earlier-message',
      });
      expect(f.content()).toStartWith('Please read this\n');
      if (mode === 'saved') {
        expect(f.meta()).toMatchObject({ name: 'report.pdf', mime: 'application/pdf', url: 'https://files.test/report.pdf' });
        expect(f.content()).toContain('[file attachment received: report.pdf');
      } else {
        expect(f.meta()).not.toHaveProperty('url');
        expect(f.meta()).not.toHaveProperty('local_path');
        expect(f.content()).toContain(mode === 'failed' ? 'Reason: download refused' : '[attachment(s) still downloading: report.pdf; they follow in a separate note]');
      }
      jest.advanceTimersByTime(ATTACH_TIMEOUT_MS + 1);
      expect(f.notifs).toHaveLength(1);
    });
  }

  test('several attachments and a partial timeout reuse one caption', async () => {
    const f = fixture();
    await f.relay.handleEvent(message(['saved.pdf', 'failed.pdf', 'missing.pdf']));
    await f.relay.handleEvent(attachment());
    await f.relay.handleEvent(attachment(true, 1));
    await deliver(f.relay, 'timeout');
    expect(f.notifs).toHaveLength(3);
    expect(f.content()).toStartWith('Please read this\n');
    expect(f.content(1)).not.toContain('Please read this');
    expect(f.content(2)).toBe('[attachment(s) still downloading: missing.pdf; they follow in a separate note]');
  });

  test('dropping pending messages drops their timeouts too', async () => {
    const f = fixture();
    await f.relay.handleEvent(message());
    f.relay.dropPending();
    await deliver(f.relay, 'timeout');
    expect(f.notifs).toHaveLength(0);
  });
});
