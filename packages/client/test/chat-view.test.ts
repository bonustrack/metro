import { describe, expect, test } from 'bun:test';
import { NO_SECTION_ORDERS, type ChatListView } from '@metro-labs/core/chat-tags';
import { fetchChatView, saveChatView } from '../src/api/chat-tags.js';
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
});
