import { describe, expect, test } from 'bun:test';
import { renameAnswer, servesChatTools, sharedAnswer, sharedFileOf, sharedText, tagsAnswer, typeOfName, type ToolAnswer } from '../src/chat-tools.ts';

const textOf = (result: ToolAnswer): string => result.text;

describe('which chat sessions the daemon serves the chat tools to', () => {
  test('only Codex and agy, the runtimes with no chat server of their own', () => {
    expect(['codex', 'agy', ' Codex ', 'AGY'].map(servesChatTools)).toEqual([true, true, true, true]);
    expect(['base', '1', '', undefined, 'claude'].map(servesChatTools)).toEqual([false, false, false, false, false]);
  });
});

describe('share_file', () => {
  test('names and types a file from its path, or from the name given', () => {
    expect(sharedFileOf('/home/agent/chart.png', undefined)).toEqual({ path: '/home/agent/chart.png', name: 'chart.png', type: 'image/png' });
    expect(sharedFileOf('/home/agent/chart.png', 'Sales\n/Q3.png')).toEqual({ path: '/home/agent/chart.png', name: 'Sales Q3.png', type: 'image/png' });
    expect(sharedFileOf('/home/agent/notes.md', 'notes')).toEqual({ path: '/home/agent/notes.md', name: 'notes', type: 'text/markdown' });
    expect(sharedAnswer(sharedText('a.pdf'))).toBe(true);
    expect(sharedAnswer('There is no file at that path.')).toBe(false);
    expect(['a.PDF', 'b.jpg', 'c.zip', 'd.json', 'e.csv', 'f.txt', 'g.weird', 'h'].map(typeOfName)).toEqual([
      'application/pdf',
      'image/jpeg',
      'application/zip',
      'application/json',
      'text/csv',
      'text/plain',
      'application/octet-stream',
      'application/octet-stream',
    ]);
  });
});

describe('rename_chat', () => {
  test('hands the daemon a clean title and says so', () => {
    const asked: string[] = [];
    const result = renameAnswer('  Tracker \n move ', (title) => { asked.push(title); });
    expect(asked).toEqual(['Tracker move']);
    expect(result.isError).toBe(false);
    expect(textOf(result)).toBe('Renamed this chat to "Tracker move".');
  });

  test('refuses an empty or too long title without asking the daemon', () => {
    const asked: string[] = [];
    for (const title of ['   ', 'x'.repeat(81)]) expect(renameAnswer(title, (t) => { asked.push(t); }).isError).toBe(true);
    expect(asked).toEqual([]);
  });
});

const ANSWER = { tags: { project: 'Metro', status: null, labels: ['bug', 'ui'] }, options: { projects: ['Metro', 'Stage'], statuses: ['Todo', 'Done'], labels: ['bug', 'ui', 'design'] }, changed: true };

describe('chat_tags', () => {
  test('with no field it reads what the chat has and the names the organization uses', async () => {
    const asked: unknown[] = [];
    const result = await tagsAnswer({}, (change) => { asked.push(change); return Promise.resolve({ ...ANSWER, changed: false }); });
    expect(asked).toEqual([{}]);
    expect(result.isError).toBe(false);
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
