import { describe, expect, test } from 'bun:test';
import { ApiError } from '@metro-labs/http/api-error';
import { fieldLine, tagsFromLine, type ChatTagsCall } from '../src/chat/tags.ts';
import { postChatTags } from '../src/connectors/chat-reply.ts';
import { METRO_API } from '../src/connectors/metro-api.ts';

const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

function proc(): { chat: string; sent: Record<string, unknown>[]; send: (value: Record<string, unknown>) => void } {
  const sent: Record<string, unknown>[] = [];
  return { chat: 'chat0000001', sent, send: (value) => { sent.push(value); } };
}

const ANSWER = { tags: { project: 'Metro', status: null, priority: null, labels: ['bug'] }, options: { projects: ['Metro'], statuses: [], labels: ['bug'] }, changed: true, extra: 'dropped' };

describe('a tags line from the chat session', () => {
  test('asks metro.box for that chat with a clean change and sends the answer back with the same id', async () => {
    const asked: unknown[] = [];
    const call: ChatTagsCall = (chat, change) => { asked.push([chat, change]); return Promise.resolve(ANSWER); };
    const from = proc();
    tagsFromLine(from, { t: 'tags', id: 't1', change: { project: ' Metro ', labels: ['bug', 'BUG'] } }, call);
    await settled();
    expect(asked).toEqual([['chat0000001', { project: 'Metro', labels: ['bug'] }]]);
    expect(from.sent).toEqual([{ t: 'tags', id: 't1', tags: ANSWER.tags, options: ANSWER.options, changed: true }]);
  });

  test('a read has no field', async () => {
    const asked: unknown[] = [];
    const from = proc();
    tagsFromLine(from, { t: 'tags', id: 't2', change: {} }, (_chat, change) => { asked.push(change); return Promise.resolve({ ...ANSWER, changed: false }); });
    await settled();
    expect(asked).toEqual([{}]);
    expect(from.sent[0]?.changed).toBe(false);
  });

  test("a refusal goes back in metro.box's words, any other failure in plain ones, and nothing throws", async () => {
    const from = proc();
    tagsFromLine(from, { t: 'tags', id: 't1', change: {} }, () => Promise.reject(new ApiError('This agent changed this chat too often.', 400)));
    tagsFromLine(from, { t: 'tags', id: 't2', change: {} }, () => Promise.reject(new Error('socket hang up')));
    await settled();
    expect(from.sent).toEqual([
      { t: 'tags', id: 't1', error: 'This agent changed this chat too often.' },
      { t: 'tags', id: 't2', error: 'metro.box did not take the change. Try again later.' },
    ]);
  });

  test('a line with no usable id is dropped, a bad change or a box that cannot ask is answered at once', async () => {
    const asked: unknown[] = [];
    const call: ChatTagsCall = (_chat, change) => { asked.push(change); return Promise.resolve(ANSWER); };
    const from = proc();
    for (const id of [undefined, 7, '', 'x1', 't', `t${'1'.repeat(13)}`]) tagsFromLine(from, { t: 'tags', id, change: {} }, call);
    tagsFromLine(from, { t: 'tags', id: 't3', change: { labels: 'bug' } }, call);
    tagsFromLine(from, { t: 'tags', id: 't4' }, call);
    tagsFromLine(from, { t: 'tags', id: 't5', change: {} }, undefined);
    await settled();
    expect(asked).toEqual([]);
    expect(from.sent.map((line) => line.id)).toEqual(['t3', 't4', 't5']);
    expect(from.sent.every((line) => typeof line.error === 'string')).toBe(true);
  });

  test('the title line still renames, and the tags line asks', async () => {
    const renamed: string[] = [];
    const asked: unknown[] = [];
    const deps = { rename: (_chat: string, title: string): Promise<void> => { renamed.push(title); return Promise.resolve(); }, tags: ((_chat, change) => { asked.push(change); return Promise.resolve(ANSWER); }) satisfies ChatTagsCall };
    const from = proc();
    fieldLine(from, { t: 'title', title: ' New  name ' }, deps);
    fieldLine(from, { t: 'tags', id: 't1', change: { status: 'Done' } }, deps);
    await settled();
    expect(renamed).toEqual(['New name']);
    expect(asked).toEqual([{ status: 'Done' }]);
  });

  test('a box with no agent key refuses without calling metro.box', async () => {
    await expect(postChatTags('chat0000001', {}, METRO_API, null)).rejects.toThrow('not linked to metro.box');
  });
});
