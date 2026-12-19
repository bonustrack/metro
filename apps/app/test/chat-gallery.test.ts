import { describe, expect, test } from 'bun:test';
import type { ChatFile, ChatPart } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { galleryImages, galleryKeyStep, galleryStep, swipeStep } from '../src/lib/chat-gallery.ts';
import { plainKey } from '../src/lib/list-keys.ts';

const file = (id: string, type = 'image/png'): ChatFile => ({ id, name: `${id}.${type.split('/')[1] ?? 'bin'}`, type, size: 10 });

const part = (id: string, type = 'image/png'): ChatPart => ({ type: 'file', file: file(id, type) });

const base = (id: string, seq: number): ChatMessage => ({ id, seq, role: 'user', author: 'u1', replyTo: null, answeredBy: null, at: seq, text: '', files: [], model: null, reply: null, event: null });

const asked = (id: string, seq: number, files: ChatFile[], answeredBy: string | null = null): ChatMessage => ({ ...base(id, seq), files, answeredBy });

const replied = (id: string, seq: number, replyTo: string, parts: ChatPart[]): ChatMessage => ({ ...base(id, seq), role: 'assistant', author: null, replyTo, reply: { parts, state: 'done', error: null } });

const ids = (images: readonly { file: ChatFile }[]): string[] => images.map((image) => image.file.id);

describe('the images of a chat, in the order the chat shows them', () => {
  test('every image of the people and the agent, oldest first, and nothing that is not an image', () => {
    const messages = [
      asked('m1', 1, [file('a'), file('doc', 'application/pdf'), file('b', 'image/JPEG')], 'r1'),
      replied('r1', 2, 'm1', [{ type: 'text', text: 'here' }, part('c'), part('clip', 'video/mp4')]),
      { ...base('e1', 3), role: 'event' as const },
      asked('m2', 4, [file('d', 'image/webp')]),
    ];
    const images = galleryImages({ messages, live: null, liveAfter: null, post: null });
    expect(ids(images)).toEqual(['a', 'b', 'c', 'd']);
    expect(images.map((image) => [image.settled, image.message])).toEqual([[true, 'm1'], [true, 'm1'], [true, null], [false, 'm2']]);
  });

  test('a reply being written sits after the message it answers, else at the end, and a reply posted later comes last', () => {
    const messages = [asked('m1', 1, [file('a')]), asked('m2', 2, [file('b')])];
    const placed = galleryImages({ messages, live: [part('live')], liveAfter: 'm1', post: [part('post')] });
    expect(ids(placed)).toEqual(['a', 'live', 'b', 'post']);
    expect(ids(galleryImages({ messages, live: [part('live')], liveAfter: 'gone', post: null }))).toEqual(['a', 'b', 'live']);
    expect(ids(galleryImages({ messages, live: null, liveAfter: 'm1', post: null }))).toEqual(['a', 'b']);
  });

  test('a file shown twice, saved and still live, is one image at its first place', () => {
    const messages = [asked('m1', 1, [file('a')], 'r1'), replied('r1', 2, 'm1', [part('c')])];
    expect(ids(galleryImages({ messages, live: [part('c'), part('d')], liveAfter: null, post: null }))).toEqual(['a', 'c', 'd']);
  });
});

describe('moving through the images', () => {
  const images = [file('a'), file('b'), file('c')].map((one) => ({ file: one }));

  test('left and right move one image and stop at the first and the last, never wrapping', () => {
    expect(galleryStep(images, 'b', -1)?.file.id).toBe('a');
    expect(galleryStep(images, 'b', 1)?.file.id).toBe('c');
    expect(galleryStep(images, 'a', -1)).toBeNull();
    expect(galleryStep(images, 'c', 1)).toBeNull();
    expect(galleryStep(images, 'elsewhere', 1)).toBeNull();
  });

  test('only the left and right arrow keys move, and not with a modifier held', () => {
    const press = (key: string, shiftKey = false): number => galleryKeyStep(plainKey({ key, shiftKey, metaKey: false, ctrlKey: false, altKey: false }));
    expect(press('ArrowLeft')).toBe(-1);
    expect(press('ArrowRight')).toBe(1);
    expect(press('ArrowUp')).toBe(0);
    expect(press('j')).toBe(0);
    expect(press('ArrowRight', true)).toBe(0);
  });

  test("a swipe moves like Stage's: 48 px sideways at least, and clearly more sideways than up or down", () => {
    expect(swipeStep(-60, 10)).toBe(1);
    expect(swipeStep(60, -10)).toBe(-1);
    expect(swipeStep(-47, 0)).toBe(0);
    expect(swipeStep(-60, 45)).toBe(0);
    expect(swipeStep(-60, 40)).toBe(1);
  });
});
