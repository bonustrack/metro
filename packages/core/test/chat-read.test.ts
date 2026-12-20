import { describe, expect, test } from 'bun:test';
import { mergeChatMessages } from '../src/chat-read.ts';

const m = (seq: number, text = 'v1'): { id: string; seq: number; text: string } => ({ id: 'm' + String(seq), seq, text });
const held = [m(1), m(2), m(3), m(4)];

describe('merging a partial chat read into the copy the page holds', () => {
  test('drops what left the window, replaces what changed in place, adds what is new, and keeps the rest as it was', () => {
    const merged = mergeChatMessages(held, { from: 2, after: 4, total: 4, messages: [m(3, 'v2'), m(5)] });
    expect(merged?.map((one) => one.id + one.text)).toEqual(['m2v1', 'm3v2', 'm4v1', 'm5v1']);
    expect(merged?.[0]).toBe(held[1]);
  });

  test('drops what the page added past after and takes the copy the answer brings', () => {
    expect(mergeChatMessages([...held, m(5, 'local')], { from: 1, after: 4, total: 5, messages: [m(5, 'saved')] })?.at(-1)?.text).toBe('saved');
  });

  test('refuses an answer that does not fit the copy: a change to a message it does not hold, a wrong count, or a new message out of order or twice', () => {
    expect(mergeChatMessages(held, { from: 3, after: 4, total: 2, messages: [m(2, 'v2')] })).toBeNull();
    expect(mergeChatMessages(held, { from: 1, after: 4, total: 6, messages: [m(5)] })).toBeNull();
    expect(mergeChatMessages(held, { from: 1, after: 4, total: 6, messages: [m(6), m(5)] })).toBeNull();
    expect(mergeChatMessages(held, { from: 1, after: 4, total: 5, messages: [{ ...m(4), seq: 9 }] })).toBeNull();
  });
});
