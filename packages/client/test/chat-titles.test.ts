import { describe, expect, test } from 'bun:test';
import { fetchChatTitles } from '../src/api/chat-titles.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

signedIn({ role: 'member' });

describe('the titles of every chat, for the search', () => {
  test('are read with no search text in the request, and a row with no id is left out', async () => {
    const chat = { id: 'one', agent: 'emma1', title: 'Plan the offsite', project: 'Travel', updatedAt: 5 };
    serve({ chats: [chat, { ...chat, id: 'two', project: null }, { title: 'No id' }] });
    expect(await fetchChatTitles()).toEqual([chat, { ...chat, id: 'two', project: null }]);
    expect(calls.map((call) => [call.method, new URL(call.url).pathname + new URL(call.url).search])).toEqual([['GET', '/api/chats/titles']]);
  });

  test('an answer without a list is an error, never an empty search', async () => {
    serve({ ok: true });
    await expect(fetchChatTitles()).rejects.toThrow();
  });
});
