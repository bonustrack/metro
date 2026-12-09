import { describe, expect, test } from 'bun:test';
import { renameAnswer } from '../src/rename-chat.ts';

const textOf = (result: ReturnType<typeof renameAnswer>): string => (result.content[0]?.type === 'text' ? result.content[0].text : '');

describe('rename_chat', () => {
  test('hands the daemon a clean title and says so', () => {
    const asked: string[] = [];
    const result = renameAnswer('  Tracker \n move ', (title) => { asked.push(title); });
    expect(asked).toEqual(['Tracker move']);
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Renamed this chat to "Tracker move".');
  });

  test('refuses an empty or too long title without asking the daemon', () => {
    const asked: string[] = [];
    for (const title of ['   ', 'x'.repeat(81)]) expect(renameAnswer(title, (t) => { asked.push(t); }).isError).toBe(true);
    expect(asked).toEqual([]);
  });
});
