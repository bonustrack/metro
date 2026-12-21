import { describe, expect, test } from 'bun:test';
import { TagAsks, type TagsLine } from '../src/chat-tags-tool.ts';

describe('the questions a chat session asks the daemon about its tags', () => {
  test('each goes out as one line with its own id, and the answer with that id settles it', async () => {
    const lines: TagsLine[] = [];
    const asks = new TagAsks((line) => { lines.push(line); });
    const first = asks.ask({ status: 'Done' });
    const second = asks.ask({});
    expect(lines).toEqual([{ t: 'tags', id: 't1', change: { status: 'Done' } }, { t: 'tags', id: 't2', change: {} }]);
    asks.answer('t2', { tags: {} });
    asks.answer('t1', { error: 'no' });
    asks.answer('t9', { error: 'nobody waits for this' });
    expect([await first, await second]).toEqual([{ error: 'no' }, { tags: {} }]);
  });

  test('without an answer it gives up and says so', async () => {
    const asks = new TagAsks(() => undefined, 5);
    const answer = await asks.ask({});
    expect(answer).toEqual({ error: 'metro.box did not answer in time, so nothing is known to have changed.' });
    asks.answer('t1', { tags: {} });
  });
});
