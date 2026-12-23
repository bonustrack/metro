import { describe, expect, test } from 'bun:test';
import { NO_SECTION_ORDERS, type ChatListView } from '@metro-labs/core/chat-tags';
import { fetchChatView, fetchFavoriteModels, orderFavoriteModels, saveChatView, saveFavoriteModel } from '../src/api/chat-tags.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

const SORT = { by: 'updated', direction: 'desc' } as const;
const SECTIONS = { ...NO_SECTION_ORDERS, project: ['wesh', null, 'snapshot'] };
const VIEW: ChatListView = { groupBy: 'project', sort: SORT, agents: [], sections: SECTIONS };

signedIn({ role: 'member' });

describe('the order of the sections of the chat list on metro.box', () => {
  test('a save sends the order of every grouping with the view, and reads back what metro.box kept', async () => {
    serve({ view: VIEW });
    expect(await saveChatView(VIEW)).toEqual(VIEW);
    expect(calls.map((call) => [call.method, call.url.endsWith('/api/chats/view'), call.body])).toEqual([['PUT', true, VIEW]]);
  });

  test('an api that does not know the order answers without it, and that reads as no saved order', async () => {
    serve({ view: { groupBy: 'project', sort: SORT, agents: [] } });
    expect(await fetchChatView()).toEqual({ ...VIEW, sections: NO_SECTION_ORDERS });
    serve({ view: { groupBy: 'project', sort: SORT, agents: [] } });
    expect((await saveChatView(VIEW)).sections).toEqual(NO_SECTION_ORDERS);
  });

  test('saved fields round-trip on the view and malformed fields are ignored', async () => {
    const withFields: ChatListView = { ...VIEW, fields: ['members', 'labels', 'avatar'] };
    serve({ view: withFields });
    expect(await saveChatView(withFields)).toEqual(withFields);
    serve({ view: { ...VIEW, fields: ['unknown'] } });
    expect((await fetchChatView()).fields).toBeUndefined();
  });
});

describe('the favorite models of the signed-in person', () => {
  const OPUS = { connection: 'connRouter1', model: 'anthropic/claude-opus-5' };

  test('a star sends one model and a yes or no, and reads back the whole list metro.box kept', async () => {
    serve({ favorites: [OPUS] });
    expect(await saveFavoriteModel(OPUS, true)).toEqual([OPUS]);
    expect(calls.map((call) => [call.method, call.url.endsWith('/api/chats/view/favorites'), call.body])).toEqual([['PUT', true, { ...OPUS, favorite: true }]]);
  });

  test('a new order sends every model as {connection, model} only, and reads back the order metro.box kept', async () => {
    const SONNET = { connection: 'connRouter1', model: 'anthropic/claude-sonnet-5' };
    serve({ favorites: [SONNET, OPUS] });
    expect(await orderFavoriteModels([{ ...SONNET, favorite: true } as typeof SONNET, OPUS])).toEqual([SONNET, OPUS]);
    expect(calls.map((call) => [call.method, call.url.endsWith('/api/chats/view/favorites'), call.body])).toEqual([['PUT', true, { order: [SONNET, OPUS] }]]);
  });

  test('a read keeps only well formed models, once each, and an answer without a list is no favorite', async () => {
    serve({ favorites: [OPUS, OPUS, { connection: 'short', model: 'm' }, 'x'] });
    expect(await fetchFavoriteModels()).toEqual([OPUS]);
    expect(calls.map((call) => call.method)).toEqual(['GET']);
    serve({});
    expect(await fetchFavoriteModels()).toEqual([]);
  });
});
