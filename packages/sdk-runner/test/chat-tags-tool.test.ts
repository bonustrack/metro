import { describe, expect, test } from 'bun:test';
import { TagAsks, tagsAnswer, type TagsLine } from '../src/chat-tags-tool.ts';

const textOf = (result: Awaited<ReturnType<typeof tagsAnswer>>): string => (result.content[0]?.type === 'text' ? result.content[0].text : '');

const ANSWER = { tags: { project: 'Metro', status: null, labels: ['bug', 'ui'] }, options: { projects: ['Metro', 'Stage'], statuses: ['Todo', 'Done'], labels: ['bug', 'ui', 'design'] }, changed: true };

describe('chat_tags', () => {
  test('with no field it reads what the chat has and the names the organization uses', async () => {
    const asked: unknown[] = [];
    const result = await tagsAnswer({}, (change) => { asked.push(change); return Promise.resolve({ ...ANSWER, changed: false }); });
    expect(asked).toEqual([{}]);
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(['This chat now has:', 'Project: "Metro"', 'Status: none', 'Priority: none', 'Labels: "bug", "ui"', 'Names the organization already uses:', 'Statuses: "Todo", "Done"', 'Labels: "bug", "ui", "design"'].join('\n'));
  });

  test('a change is cleaned before it is asked, and the answer says whether something changed', async () => {
    const asked: unknown[] = [];
    const ask = (changed: boolean) => (change: unknown): Promise<unknown> => { asked.push(change); return Promise.resolve({ ...ANSWER, changed }); };
    expect(textOf(await tagsAnswer({ status: '  Todo \n', labels: ['bug', 'Bug', ' ui '] }, ask(true)))).toStartWith('Changed.\nThis chat now has:');
    expect(asked).toEqual([{ status: 'Todo', labels: ['bug', 'ui'] }]);
    expect(textOf(await tagsAnswer({ status: null }, ask(false)))).toStartWith('Nothing changed: the chat already had these.');
    await tagsAnswer({ priority: 'high' }, ask(true));
    await tagsAnswer({ priority: null }, ask(true));
    expect(asked.slice(2)).toEqual([{ priority: 'High' }, { priority: null }]);
    const high = await tagsAnswer({}, () => Promise.resolve({ ...ANSWER, tags: { ...ANSWER.tags, priority: 'High' } }));
    expect(textOf(high).split('\n')[3]).toBe('Priority: "High"');
  });

  test('a bad field is refused without asking', async () => {
    const asked: unknown[] = [];
    const ask = (change: unknown): Promise<unknown> => { asked.push(change); return Promise.resolve(ANSWER); };
    for (const project of ['Metro', null, 7]) {
      const refused = await tagsAnswer({ project, status: 'Done' }, ask);
      expect([refused.isError, textOf(refused)]).toEqual([true, 'You cannot change the project of a chat. A person sets it on metro.box.']);
    }
    for (const args of [{ status: 7 }, { priority: 'Soon' }, { priority: 2 }, { labels: 'bug' }, { labels: ['ok', ''] }, { labels: Array.from({ length: 17 }, (_, at) => `l${String(at)}`) }]) expect((await tagsAnswer(args, ask)).isError).toBe(true);
    expect(asked).toEqual([]);
  });

  test("a refusal is told in metro.box's words, and an unreadable answer is an error", async () => {
    const refused = await tagsAnswer({ status: 'Done' }, () => Promise.resolve({ error: 'This agent changed this chat too often. Try again later.' }));
    expect([refused.isError, textOf(refused)]).toEqual([true, 'This agent changed this chat too often. Try again later.']);
    expect((await tagsAnswer({}, () => Promise.resolve(null))).isError).toBe(true);
    expect((await tagsAnswer({}, () => Promise.resolve({ error: 42 }))).isError).toBe(true);
  });

  test('a name from the organization cannot break out of its line', async () => {
    const result = await tagsAnswer({}, () => Promise.resolve({ tags: { project: 'a"\nb', status: null, labels: [] }, options: {}, changed: false }));
    expect(textOf(result).split('\n')[1]).toBe('Project: "a\\" b"');
  });
});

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
