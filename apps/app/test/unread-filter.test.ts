import { expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Chat } from '@metro-labs/client/api/chats';
import { unreadCount, unreadRows } from '../src/lib/shown-chats.ts';

const chat = (id: string, activity: Chat['activity'] = null): Chat => ({ id, agent: 'a', title: id, createdBy: 'ann', shared: 'private', members: [], pinned: false, manage: true, activity, createdAt: 1, updatedAt: 1 });

test('the filter keeps what the row dot and the footer badge call unread', () => {
  const chats = [chat('one', 'unread'), chat('two'), chat('three', 'working'), chat('four', 'unread')];
  const ids = (open: string | null, kept: string | null): string[] => unreadRows(chats, open, kept).map((one) => one.id);
  expect(ids(null, null)).toEqual(['one', 'four']);
  expect(ids(null, null)).toHaveLength(unreadCount(chats));
  expect(ids('one', null)).toEqual(['four']);
  expect(ids('one', 'one')).toEqual(['one', 'four']);
  expect(ids('two', 'one')).toEqual(['one', 'four']);
});

const page = `
globalThis.window = globalThis;
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import * as react from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NO_CHAT_LIST_VIEW, NO_CHAT_TAGS } from '@metro-labs/core/chat-tags';
import { clearAccount } from '@metro-labs/client/auth/account';
import { installTestAccount } from '../../packages/client/test/account-fixture.ts';
import { configurePlatform, memoryKeyValue, readItem } from '@metro-labs/client/platform';
configurePlatform({ kv: memoryKeyValue() });
const { createElement } = react;
const none = () => null;
const wrap = ({ children }) => createElement('div', null, children);
mock.module('react', () => ({ ...react, useEffect: (run) => { run(); } }));
mock.module('react-native', () => ({
  Pressable: wrap, View: wrap, TextInput: none, Keyboard: {},
  StyleSheet: { create: (styles) => styles, flatten: (styles) => styles },
  Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default },
  Dimensions: { get: () => ({ width: globalThis.wide ? 1280 : 390, height: 844 }), addEventListener: () => ({ remove: () => undefined }) },
}));
const kit = { badge: { Badge: ({ label }) => label + ' ' }, pressable: { Pressable: (props) => createElement('div', null, props['aria-pressed'] ? '*' : '', props.children) }, column: { Column: wrap }, row: { Row: wrap }, text: { Text: wrap }, button: { Button: none }, 'theme-context': { useKitPalette: () => ({}) } };
for (const [name, parts] of Object.entries(kit)) mock.module('@stage-labs/kit/react-native/' + name, () => parts);
const replace = (path, parts) => mock.module('./src/components/' + path + '.js', () => parts);
const empty = (parts) => { for (const [path, names] of Object.entries(parts)) replace(path, Object.fromEntries(names.map((name) => [name, none]))); };
empty({
  Dropdown: ['PointMenu'], 'ui/ErrorState': ['ErrorState'], 'ui/LineRow': ['LineRowSkeleton'], 'ui/Skeleton': ['Skeleton', 'SkeletonText'],
  'discussions/ChatTop': ['titleOf'], 'discussions/PinDrag': ['PinItem', 'PinList'],
});
replace('ui/InlineRename', { useRenameEdit: () => ({ set: none }) });
replace('discussions/ChatMenu', { useRenameChat: none, useChatActions: () => ({ items: [], dialogs: null }) });
replace('discussions/SectionDrag', { SectionItem: wrap, SectionList: wrap, sectionHandle: none, useFailedOrder: () => [null, none] });
replace('discussions/ChatSectionHead', { SectionHead: ({ label }) => label + ' ', HEAD_TOP: 0, HEAD_BOTTOM: 0 });
replace('discussions/ChatRow', { ChatRow: ({ chat }) => chat.id + ' ' });
replace('discussions/ChatViewMenu', { ViewOptions: ({ saved, children }) => children(saved, none, null) });
replace('discussions/PhoneChatTop', { ChatBar: none, ChatSearchField: () => 'field ', OtherMatches: ({ query, listed }) => 'more for ' + query + ' than ' + listed.length });
replace('shell/ListPane', { PaneScroll: wrap });
replace('shell/PhonePane', { PhonePane: wrap, BAR_GAP: 0, BAR_ICON_PRESS: {}, BarIcon: ({ name }) => name + ' ' });
replace('board/Board', { Board: none, BoardSkeleton: none });
mock.module('./src/lib/use-now.js', () => ({ useNow: () => 1 }));
let chats = [];
const loaded = (data) => ({ data, error: null, isPending: false, isError: false, isFetched: true });
const queries = await import('./src/lib/chat-queries.ts');
mock.module('./src/lib/chat-queries.js', () => ({ ...queries, useChatViewQuery: () => loaded(NO_CHAT_LIST_VIEW), useChatsQuery: () => loaded(chats), useTagOptionsQuery: () => loaded(undefined), useChatPreviews: none }));
const account = await import('./src/lib/queries.ts');
mock.module('./src/lib/queries.js', () => ({ ...account, useServersQuery: () => loaded([]), useOrganizationQuery: () => loaded(undefined) }));
const { ChatList } = await import('./src/components/discussions/ChatList.tsx');
const { setUnreadOnly } = await import('./src/lib/unread-filter.ts');
const { setChatSearch } = await import('./src/lib/chat-search.ts');
const { toggleChatSection } = await import('./src/lib/chat-sections.ts');
const chat = (id, activity = null, pinned = false) => ({ id, agent: 'a', title: id, createdBy: 'ann', shared: 'private', members: [], tags: NO_CHAT_TAGS, pinned, manage: true, activity, createdAt: 1, updatedAt: 1 });
const shows = (next, selected = null) => { chats = next; return renderToStaticMarkup(createElement(ChatList, { selected })).replace(/<[^>]*>/g, '').trim(); };
`;

function run(code: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', `${page}${code}`], { cwd: join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  expect(result.exitCode).toBe(0);
}

test('the pills show only with an unread chat, and the list goes back to All when the last one is read', () => {
  run(`
const pin = chat('pin', null, true);
assert.equal(shows([pin, chat('one')]), 'field Pinned pin Recent one');
assert.equal(shows([pin, chat('one', 'unread'), chat('two')]), 'field *All Unread Pinned pin Recent one two');
setUnreadOnly(true);
assert.equal(readItem('metro.chats.unread'), '1');
assert.equal(shows([pin, chat('one', 'unread'), chat('two', 'unread')]), 'field All *Unread Recent one two');
assert.equal(shows([pin, chat('one', 'unread'), chat('two', 'unread')], 'one'), 'field All *Unread Recent two');
assert.equal(shows([pin, chat('one'), chat('two', 'unread')], 'two'), 'field Pinned pin Recent one two');
assert.equal(readItem('metro.chats.unread'), null);
assert.equal(shows([pin, chat('one', 'unread')]), 'field *All Unread Pinned pin Recent one');
`);
});

test('a search on a phone narrows the list in place, opens a folded section and keeps the filters', () => {
  run(`
const list = [chat('plan', null, true), chat('planet', 'unread'), chat('two', 'unread'), chat('plane')];
installTestAccount();
toggleChatSection('recent');
assert.equal(shows(list), 'field *All Unread Pinned plan Recent');
setChatSearch(' - ');
assert.equal(shows(list), 'field *All Unread Pinned plan Recent');
setChatSearch('PLAN');
assert.equal(shows(list), 'field *All Unread Pinned plan Recent planet plane more for PLAN than 3');
setUnreadOnly(true);
assert.equal(shows(list), 'field All *Unread Recent planet more for PLAN than 1');
setChatSearch('zurich');
assert.equal(shows(list), 'field All *Unread more for zurich than 0');
assert.equal(shows([]), 'field more for zurich than 0');
installTestAccount({ org_id: 'org_01OTHER00000000000' });
assert.equal(shows([]), 'field No chat yet.');
installTestAccount();
assert.equal(shows([]), 'field more for zurich than 0');
clearAccount();
assert.equal(readItem('metro.chats.search'), null);
`);
});

test('a wide screen has a search button instead of the field, and a search typed on a narrow one never narrows its list', () => {
  run(`
globalThis.wide = true;
const list = [chat('plan', null, true), chat('two')];
installTestAccount();
setChatSearch('PLAN');
assert.equal(shows(list), 'search Pinned plan Recent two');
`);
});
