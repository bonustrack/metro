import { describe, expect, test } from 'bun:test';
import { renameFromLine } from '../src/chat/rename.ts';

describe('a rename line from the chat session', () => {
  test('asks metro.box to rename the chat with a clean title', async () => {
    const asked: [string, string][] = [];
    renameFromLine('chat0000001', '  Tracker   move ', (chat, title) => { asked.push([chat, title]); return Promise.resolve(); });
    await Promise.resolve();
    expect(asked).toEqual([['chat0000001', 'Tracker move']]);
  });

  test('ignores a title that is not text, empty or too long, and a box that cannot rename', () => {
    const asked: string[] = [];
    const rename = (_chat: string, title: string): Promise<void> => { asked.push(title); return Promise.resolve(); };
    for (const raw of [42, null, '  ', 'x'.repeat(81)]) renameFromLine('chat0000001', raw, rename);
    renameFromLine('chat0000001', 'Fine', undefined);
    expect(asked).toEqual([]);
  });

  test('never throws when metro.box refuses', async () => {
    renameFromLine('chat0000001', 'Fine', () => Promise.reject(new Error('refused')));
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  });
});
