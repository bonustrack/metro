import { beforeEach, describe, expect, test } from 'bun:test';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { draftOf, keepDraft } from '../src/lib/chat-drafts.ts';
import { draftIn, editInComposer, openComposer, withDraft } from '../src/lib/chat-edit.ts';

describe('the text of a message taken back to edit', () => {
  beforeEach(() => {
    configurePlatform({ kv: memoryKeyValue() });
  });

  test('goes before what the person was writing, and is alone when they wrote nothing', () => {
    expect(withDraft('Ship it', '')).toBe('Ship it');
    expect(withDraft('Ship it', ' \n')).toBe('Ship it');
    expect(withDraft('Ship it', 'And then\n  rest')).toBe('Ship it\n\nAnd then\n  rest');
  });

  test('joins the kept draft of its chat when that chat is not open, and no other chat', () => {
    const draft = draftIn('me', 'chat-a');
    draft.keep('half a thought');
    keepDraft('me', 'chat-b', 'other');
    editInComposer('me', 'chat-a', 'Ship it');
    expect(draft.read()).toBe('Ship it\n\nhalf a thought');
    editInComposer('me', 'chat-c', 'Alone');
    expect([draftOf('me', 'chat-b'), draftOf('me', 'chat-c'), draftOf('other', 'chat-a')]).toEqual(['other', 'Alone', '']);
  });

  test('goes to the open message box, and to the kept draft again once that box is closed', () => {
    const put: string[] = [];
    const close = openComposer('chat-a', (text) => { put.push(text); });
    editInComposer('me', 'chat-a', 'Ship it');
    expect([put, draftOf('me', 'chat-a')]).toEqual([['Ship it'], '']);
    close();
    editInComposer('me', 'chat-a', 'Later');
    expect([put, draftOf('me', 'chat-a')]).toEqual([['Ship it'], 'Later']);
  });

  test('a box that closes late never closes the one that took its place', () => {
    const put: string[] = [];
    const closeOld = openComposer('chat-a', () => { put.push('old'); });
    const closeNew = openComposer('chat-a', (text) => { put.push(text); });
    closeOld();
    editInComposer('me', 'chat-a', 'Ship it');
    closeNew();
    expect(put).toEqual(['Ship it']);
  });
});
