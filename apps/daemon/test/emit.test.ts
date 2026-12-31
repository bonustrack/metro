import { describe, expect, test } from 'bun:test';
import { subscribeEvents, type MetroEvent } from '@metro-labs/core/events';
import { asLine } from '@metro-labs/core/lines';
import { makeEmit } from '../src/channels/emit.ts';
import { metroNotice } from '../src/channels/notice.ts';
import { chatEventOn } from './mcp-probe.ts';

const CHAT = 'metro://connector/agent000001/conn0000001/chat/1';

function published(events: MetroEvent[]): string[] {
  const seen: string[] = [];
  const stop = subscribeEvents((event) => { seen.push(event.id); });
  try {
    const emit = makeEmit();
    for (const event of events) emit(event);
  } finally {
    stop();
  }
  return seen;
}

describe('makeEmit', () => {
  test('an event the server hands over twice is published once, and the same id from another connector is its own event', () => {
    const event = chatEventOn(CHAT, 'hello');
    const again = { ...event, id: 'again' };
    const elsewhere = { ...event, id: 'elsewhere', line: asLine('metro://connector/agent000001/conn0000002') };
    expect(published([event, again, elsewhere])).toEqual([event.id, 'elsewhere']);
  });

  test('a metro notice has no message id, so two alike are both published', () => {
    expect(published([metroNotice(CHAT, 'Approved.'), metroNotice(CHAT, 'Approved.')])).toHaveLength(2);
  });
});
