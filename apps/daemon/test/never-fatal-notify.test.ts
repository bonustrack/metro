import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { publishEvent, type MetroEvent } from '@metro-labs/core/events';
import { Line } from '@metro-labs/core/lines';
import { ChannelRelay } from '../src/channels/relay.ts';
import { metroNotice } from '../src/channels/notice.ts';
import { channelContents, makeRelay, type Notif } from './relay-fixture.ts';

const LINE = Line.agent('agent000001');
const reasons: unknown[] = [];
const onReject = (reason: unknown): void => { reasons.push(reason); };
let stop = (): void => undefined;

const publish = (text: string): MetroEvent => {
  const event = metroNotice(LINE, text);
  publishEvent(event);
  return event;
};

function relayOver(notify: (n: Notif) => Promise<void>): { channel: ChannelRelay; notifs: Notif[]; logged: unknown[][] } {
  const logged: unknown[][] = [];
  const { relay, notifs } = makeRelay(notify);
  const channel = new ChannelRelay({ relay, log: (...a) => { logged.push(a); }, inScope: () => true });
  stop = channel.start();
  return { channel, notifs, logged };
}

beforeEach(() => {
  reasons.length = 0;
  process.on('unhandledRejection', onReject);
});

afterEach(() => {
  stop();
  process.off('unhandledRejection', onReject);
});

describe('a client that left is never fatal', () => {
  test('the failed event is logged with its line, the next one is still delivered, and nothing is left unhandled', async () => {
    let gone = true;
    const { channel, notifs, logged } = relayOver(() => (gone ? Promise.reject(new Error('Not connected')) : Promise.resolve()));
    publish('first');
    await channel.whenIdle();
    gone = false;
    publish('second');
    await channel.whenIdle();
    await Bun.sleep(20);
    expect(channelContents(notifs)).toEqual(['first', 'second']);
    const failure = logged.find((line) => String(line[0]).startsWith('channel delivery failed'))?.map(String).join(' ') ?? '';
    expect(failure).toContain(LINE);
    expect(failure).toContain('Not connected');
    expect(reasons).toEqual([]);
  });

  test('the failed event is delivered again when a stream is back, and only once', async () => {
    let gone = true;
    const { channel, notifs } = relayOver(() => (gone ? Promise.reject(new Error('Not connected')) : Promise.resolve()));
    publish('kept');
    await channel.whenIdle();
    gone = false;
    channel.replayMissed();
    channel.replayMissed();
    await channel.whenIdle();
    expect(channelContents(notifs)).toEqual(['kept', 'kept']);
    expect(reasons).toEqual([]);
  });
});
