import { expect, test } from 'bun:test';
import { notesChangeOf } from '../src/chat-notes.ts';

test('a call reads, adds or replaces the notes, and a mix or a replacement without its revision is none of them', () => {
  expect(notesChangeOf({})).toEqual({ kind: 'read' });
  expect(notesChangeOf({ revision: 3 })).toEqual({ kind: 'read' });
  expect(notesChangeOf({ add: ' a line \n' })).toEqual({ kind: 'add', text: 'a line' });
  expect(notesChangeOf({ text: '', revision: 2 })).toEqual({ kind: 'write', text: '', revision: 2 });
  for (const raw of [{ add: ' ' }, { add: 'a', text: 'b' }, { text: 'b' }, { text: 'b', revision: -1 }, { text: 4, revision: 1 }]) expect(notesChangeOf(raw)).toBeNull();
});
