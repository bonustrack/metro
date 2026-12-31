import { describe, expect, test } from 'bun:test';
import { toChatMessage } from '@metro-labs/client/api/chats';
import { firstFor, newestFirst, shownFrom } from '../src/lib/chat-feed-window.ts';
import { messageMatches, withHistory } from '../src/lib/message-search.ts';

const message = (seq: number, text: string) => toChatMessage({ id: `m${String(seq)}`, seq, text, role: 'user' });
const person = { id: 'p', name: 'Pat', picture: null, email: null };

describe('message search in the open chat', () => {
  test('matches all Jump tokens in the same message, newest first, with visible text only', () => {
    const reply = toChatMessage({ id: 'a', seq: 2, role: 'assistant', reply: { state: 'done', error: null, parts: [
      { type: 'text', text: 'First reply' }, { type: 'text', text: 'quiet note', note: true }, { type: 'text', text: 'QUARTER ending in May' },
    ] } });
    const chat = [message(1, 'First quarter'), reply, message(3, 'First'), message(4, 'quarter')];
    expect(messageMatches(chat, 'quart FIRST', 10).map((m) => m.message.id)).toEqual(['a', 'm1']);
    expect(messageMatches(chat, 'first', 1).map((m) => m.message.id)).toEqual(['m3']);
    expect(messageMatches(chat, 'quiet', 10)).toEqual([]);
    expect(messageMatches(chat, '   ', 10)).toEqual([]);
    expect(messageMatches([message(1, 'Different chat')], 'quarter', 10)).toEqual([]);
  });

  test('the preview reaches a match deep in a long message', () => {
    const [match] = messageMatches([message(1, `${'long '.repeat(250)}Here\nis the needle`)], 'needle', 1);
    expect(match?.snippet).toContain('Here is the needle');
    expect(match?.snippet.startsWith('…')).toBe(true);
  });

  test('a hit outside both the live read and the rendered rows opens by row key, without mutating the live page', () => {
    const current = { messages: Array.from({ length: 500 }, (_, i) => message(i + 51, 'New')), people: [person] };
    const earlier = { messages: [message(49, 'The needle'), message(50, 'Old'), message(51, 'Stale needle')], people: [{ ...person, name: 'Old name' }] };
    const history = withHistory(earlier, current);
    expect(history.people).toEqual([person]);
    expect(current.messages).toHaveLength(500);
    const matches = messageMatches(history.messages, 'needle', 20);
    expect(matches.map((m) => m.message.id)).toEqual(['m49']);
    const rows = history.messages.map((m) => ({ key: m.id }));
    const first = newestFirst(rows);
    expect(shownFrom(rows, first)).toBeGreaterThan(0);
    expect(shownFrom(rows, firstFor(rows, first, matches[0]?.message.id ?? null))).toBe(0);
  });
});
