import { describe, expect, test } from 'bun:test';
import { chatLink } from '@metro-labs/core/chat-links';
import { toChatMessage } from '@metro-labs/client/api/chats';
import { retryList } from '../src/lib/chat-order.ts';
import { isOwn } from '../src/lib/chat-recall.ts';
import { runWords } from '../src/lib/chat-tool-runs.ts';
import { eventWords } from '../src/lib/chat-words.ts';

const link = chatLink('#/stage/chat/5nX40Nw2kvo', 'Landing page');
const via = toChatMessage({ id: 'a', seq: 1, role: 'user', author: 'me', text: 'hi', via: link });

describe('a message from another chat of the agent', () => {
  test('is not the person\'s own and is never sent again', () => {
    expect(via.via).toBe(link);
    expect(isOwn(via, 'me')).toBe(false);
    const typed = toChatMessage({ id: 'b', seq: 2, role: 'user', author: 'me', text: 'hi', via: 'x' });
    expect(typed.via).toBeUndefined();
    expect(isOwn(typed, 'me')).toBe(true);
    expect(isOwn(typed, null)).toBe(false);
    expect(retryList([via, typed], via, true)).toEqual([typed]);
    expect(retryList([via], via, false)).toEqual([]);
  });

  test('reads in plain words in the chat that sent it', () => {
    expect(eventWords(toChatMessage({ id: 'e', role: 'event', event: { kind: 'wrote', to: link } }).event, [], null)).toBe('wrote to #Landing page');
    const step = (name: string) => ({ name: `mcp__metro__${name}`, input: '{}' });
    expect(runWords(['session_list', 'session_read', 'session_send'].map(step), (key) => key)).toBe('Listed the chats 1 time, read 1 other chat, wrote to another chat 1 time');
  });

  test('a file of this chat, or its older messages, is never called another chat', () => {
    const read = (input: object) => ({ name: 'mcp__metro__session_read', input: JSON.stringify(input) });
    expect(runWords([read({ chat: 'this', file: 'h9vtssdNpFk' })], (key) => key)).toBe('Opened 1 shared file');
    expect(runWords([read({ chat: 'this', skip: 50 }), read({ chat: '5nX40Nw2kvo' })], (key) => key)).toBe('Read back in this chat 1 time, read 1 other chat');
  });
});
