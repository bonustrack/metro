import { describe, expect, test } from 'bun:test';
import { browserMenuWins, noteSelection, selectionAtPress } from '../src/lib/message-menu.ts';

const inside = (found: boolean): { closest: (selector: string) => unknown } => ({ closest: () => (found ? {} : null) });

describe('the menu of a message', () => {
  test('a right click opens it on plain message text, and the browser keeps its own menu on a link, a picture, a video or selected text', () => {
    expect(browserMenuWins(inside(false), '')).toBe(false);
    expect(browserMenuWins(inside(false), '   ')).toBe(false);
    expect(browserMenuWins(inside(true), '')).toBe(true);
    expect(browserMenuWins(inside(false), 'some words')).toBe(true);
    expect(browserMenuWins(null, '')).toBe(false);
  });

  test('the selection that counts is the one from before the press, since a Mac selects the word under a right click', () => {
    expect(selectionAtPress()).toBe('');
    noteSelection('picked by the person');
    expect(browserMenuWins(inside(false), selectionAtPress())).toBe(true);
    noteSelection('');
    expect(browserMenuWins(inside(false), selectionAtPress())).toBe(false);
  });
});
