import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { configurePlatform, memoryKeyValue, readItem } from '@metro-labs/client/platform';
import { draftChats, draftOf, keepDraft } from '../src/lib/chat-drafts.ts';
import { NO_RECALL, ownTexts, recallStep, type Recall } from '../src/lib/chat-recall.ts';

const said = (id: string, role: ChatMessage['role'], author: string | null, text: string | null): ChatMessage => ({ id, seq: 1, role, author, replyTo: null, answeredBy: null, at: 1, text, files: [], reply: null });

const HISTORY = ['first', 'second', 'third'];

function press(keys: ('up' | 'down')[], start = '', atEdge = true): { text: string; state: Recall; handled: boolean[] } {
  let text = start;
  let state = NO_RECALL;
  const handled: boolean[] = [];
  for (const key of keys) {
    const moved = recallStep(HISTORY, state, text, key, atEdge);
    handled.push(moved !== null);
    if (moved !== null) ({ text, state } = moved);
  }
  return { text, state, handled };
}

describe('going through my own messages with the arrows', () => {
  test('the history is what this person wrote, oldest first, with no reply, nobody else, no empty text and no repeat in a row', () => {
    const thread = [said('a', 'user', 'me', 'first'), said('b', 'assistant', null, 'a reply'), said('c', 'user', 'me', 'second'), said('d', 'user', 'other', 'theirs'), said('e', 'user', 'me', 'second'), said('f', 'user', 'me', '  '), said('g', 'user', 'me', null)];
    expect(ownTexts(thread, 'me')).toEqual(['first', 'second']);
    expect(ownTexts([...thread, { ...said('h', 'user', 'me', 'from another chat'), via: '[#Build](https://metro.box/#/o/chat/chat0000002)' }], 'me')).toEqual(['first', 'second']);
    expect(ownTexts(thread, 'other')).toEqual(['theirs']);
    expect(ownTexts(thread, null)).toEqual([]);
  });

  test('up goes to older messages and stops at the oldest, down comes back to the newest and then to the empty composer', () => {
    expect(press(['up']).text).toBe('third');
    expect(press(['up', 'up', 'up']).text).toBe('first');
    expect(press(['up', 'up', 'up', 'up', 'up'])).toMatchObject({ text: 'first', handled: [true, true, true, true, true] });
    expect(press(['up', 'up', 'down']).text).toBe('third');
    expect(press(['up', 'up', 'down', 'down'])).toMatchObject({ text: '', state: NO_RECALL });
  });

  test('down past the newest brings back the draft that was there before', () => {
    expect(press(['up', 'up', 'down', 'down'], 'half a thought')).toMatchObject({ text: 'half a thought', state: NO_RECALL });
  });

  test('the arrows are left alone when there is nothing to do with them', () => {
    expect(press(['down']).handled).toEqual([false]);
    expect(press(['up'], 'line one\nline two', false).handled).toEqual([false]);
    expect(recallStep([], NO_RECALL, '', 'up', true)).toBeNull();
    expect(press(['up', 'up', 'down', 'down', 'down']).handled).toEqual([true, true, true, true, false]);
  });

  test('inside a recalled message of several lines the arrows move the caret, up leaves it from the first line and down from the last', () => {
    const recalled = { at: 1, draft: '' };
    expect(recallStep(HISTORY, recalled, 'second', 'up', false)).toBeNull();
    expect(recallStep(HISTORY, recalled, 'second', 'down', false)).toBeNull();
    expect(recallStep(HISTORY, recalled, 'second', 'up', true)?.text).toBe('first');
    expect(recallStep(HISTORY, recalled, 'second', 'down', true)?.text).toBe('third');
  });

  test('a recalled message that was edited is a draft: up starts again from the newest and keeps it', () => {
    const moved = recallStep(HISTORY, { at: 1, draft: '' }, 'second, changed', 'up', true);
    expect(moved).toEqual({ state: { at: 2, draft: 'second, changed' }, text: 'third' });
    expect(recallStep(HISTORY, { at: 1, draft: '' }, 'second, changed', 'down', true)).toBeNull();
  });
});

describe('a draft is kept per chat on this device', () => {
  beforeEach(() => {
    configurePlatform({ kv: memoryKeyValue() });
  });

  test('what was typed and not sent comes back in that chat, and sending or clearing it forgets it', () => {
    keepDraft('me', 'chat-a', 'not sent yet');
    keepDraft('me', 'chat-b', 'another one');
    expect(draftOf('me', 'chat-a')).toBe('not sent yet');
    expect(draftOf('me', 'chat-b')).toBe('another one');
    expect(draftOf('me', 'chat-c')).toBe('');
    expect([...draftChats('me')]).toEqual(['chat-a', 'chat-b']);
    expect(draftChats('other').size).toBe(0);
    keepDraft('me', 'chat-a', '');
    expect([...draftChats('me')]).toEqual(['chat-b']);
    expect(draftOf('me', 'chat-a')).toBe('');
    keepDraft('me', 'chat-b', '   ');
    expect(readItem('metro.chat.drafts')).toBeNull();
  });

  test('another person on this browser never sees them, and their first draft replaces them', () => {
    keepDraft('me', 'chat-a', 'private words');
    expect(draftOf('other', 'chat-a')).toBe('');
    expect(draftOf(null, 'chat-a')).toBe('');
    keepDraft('other', 'chat-z', 'theirs');
    expect(draftOf('me', 'chat-a')).toBe('');
    expect(readItem('metro.chat.drafts')).not.toContain('private words');
  });

  test('only the 50 newest drafts are kept, and a broken stored value reads as no draft', () => {
    for (let i = 0; i < 52; i += 1) keepDraft('me', `chat-${String(i)}`, `draft ${String(i)}`);
    expect(draftOf('me', 'chat-0')).toBe('');
    expect(draftOf('me', 'chat-1')).toBe('');
    expect(draftOf('me', 'chat-2')).toBe('draft 2');
    expect(draftOf('me', 'chat-51')).toBe('draft 51');
    configurePlatform({ kv: memoryKeyValue({ 'metro.chat.drafts': '{not json' }) });
    expect(draftOf('me', 'chat-2')).toBe('');
  });
});
