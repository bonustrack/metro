import { describe, expect, test } from 'bun:test';
import { chatFileOf, fitReply, type ChatReply } from '../src/chat.ts';
import { chatImageFactsOf, plainFile, withoutPreview } from '../src/chat-image.ts';

const PREVIEW = 'data:image/png;base64,iVBORw0KGgo=';
const FILE = { id: 'file0000001', name: 'a.png', type: 'image/png', size: 5 };

describe('what a chat knows of an image before it loads it', () => {
  test('keeps whole sides that come together and a small PNG blur', () => {
    expect(chatFileOf({ ...FILE, width: 640, height: 480, preview: PREVIEW })).toEqual({ ...FILE, width: 640, height: 480, preview: PREVIEW });
    expect(chatFileOf(FILE)).toEqual(FILE);
  });

  test('drops anything else, and the file itself stays', () => {
    for (const bad of [{ width: 640 }, { width: 0, height: 4 }, { width: 1.5, height: 4 }, { width: 200_000, height: 4 }, { width: '4', height: 4 }]) expect(chatImageFactsOf(bad)).toEqual({});
    for (const preview of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', `${PREVIEW}"`, `data:image/png;base64,${'A'.repeat(4_000)}`, 3]) expect(chatFileOf({ ...FILE, preview })).toEqual(FILE);
  });

  test('a blur, or all of it, can be left out', () => {
    const file = { ...FILE, width: 640, height: 480, preview: PREVIEW };
    expect(withoutPreview(file)).toEqual({ ...FILE, width: 640, height: 480 });
    expect(file.preview).toBe(PREVIEW);
    expect(plainFile(file)).toEqual(FILE);
  });

  test('a reply too large to save loses its blurs before any of its words', () => {
    const parts: ChatReply['parts'] = [{ type: 'text', text: 'Hello' }, { type: 'file', file: { ...FILE, width: 4, height: 3, preview: `data:image/png;base64,${'A'.repeat(2_000)}` } }];
    const reply = { parts, state: 'done', error: null } as unknown as ChatReply;
    expect(fitReply(reply)).toBe(reply);
    expect(fitReply(reply, 1_000).parts).toEqual([{ type: 'text', text: 'Hello' }, { type: 'file', file: { ...FILE, width: 4, height: 3 } }]);
  });
});
