import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { environmentManager, isServer, QueryObserver } from '@tanstack/react-query';
import { NO_CHAT_LIST_VIEW } from '@metro-labs/core/chat-tags';
import { calls, serve, signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { chatViewRead } from '../src/lib/chat-queries.ts';
import { makeQueryClient } from '../src/lib/queries.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const MINUTE = 60_000;
const realImmediate = setImmediate;

signedIn();

async function pass(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms);
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { realImmediate(resolve); });
  jest.advanceTimersByTime(0);
}

describe('the saved chat list view while metro.box does not answer', () => {
  let client = makeQueryClient(() => undefined);
  let stops: (() => void)[] = [];
  const mount = (): void => { stops.push(new QueryObserver(client, chatViewRead()).subscribe(() => undefined)); };

  beforeEach(() => {
    environmentManager.setIsServer(() => false);
    jest.useFakeTimers();
    client = makeQueryClient(() => undefined);
    stops = [];
  });

  afterEach(() => {
    for (const stop of stops) stop();
    client.clear();
    jest.useRealTimers();
    environmentManager.setIsServer(() => isServer);
  });

  test('it is read again after 5, 10, then 20 seconds, and never more than five minutes apart', async () => {
    serve({ error: 'down' }, 502);
    mount();
    await pass(0);
    for (const wait of [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 5 * MINUTE, 5 * MINUTE]) {
      const before = calls.length;
      await pass(wait - 1_000);
      expect(calls).toHaveLength(before);
      await pass(1_000);
      expect(calls).toHaveLength(before + 1);
    }
  });

  test('another part of the page that shows it does not read it again before the wait is over', async () => {
    serve({ error: 'down' }, 502);
    mount();
    await pass(0);
    mount();
    await pass(0);
    expect(calls).toHaveLength(1);
    await pass(5_000);
    expect(calls).toHaveLength(2);
  });

  test('it recovers by itself, then goes back to its normal pace', async () => {
    serve({ error: 'down' }, 502);
    mount();
    await pass(0);
    serve({ view: NO_CHAT_LIST_VIEW });
    await pass(5_000);
    expect(client.getQueryData(chatViewRead().queryKey)).toEqual(NO_CHAT_LIST_VIEW);
    expect(calls).toHaveLength(1);
    await pass(5 * MINUTE - 1_000);
    expect(calls).toHaveLength(1);
    await pass(1_000);
    expect(calls).toHaveLength(2);
  });
});

const page = `
globalThis.window = globalThis;
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NO_CHAT_LIST_VIEW, NO_CHAT_TAGS } from '@metro-labs/core/chat-tags';
const none = () => null;
const wrap = ({ children }) => createElement('div', null, children);
let shown = [];
const show = (name) => () => { shown.push(name); return null; };
const failedOnce = { data: undefined, error: new Error('down'), isPending: false, isError: true, isFetched: true };
const readAgain = { data: undefined, error: null, isPending: true, isError: false, isFetched: true };
const first = { data: undefined, error: null, isPending: true, isError: false, isFetched: false };
const loaded = (data) => ({ data, error: null, isPending: false, isError: false, isFetched: true });
mock.module('react-native', () => ({
  Pressable: wrap, View: wrap, TextInput: none, Keyboard: {},
  StyleSheet: { create: (styles) => styles, flatten: (styles) => styles },
  Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default },
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => undefined }) },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: none }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: none }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({}) }));
const empty = (parts) => { for (const [path, names] of Object.entries(parts)) mock.module('./src/components/' + path + '.js', () => Object.fromEntries(names.map((name) => [name, none]))); };
empty({ AgentAvatar: ['AgentAvatar'], Icon: ['Icon'], 'ui/ErrorState': ['ErrorState'], 'ui/StateBlock': ['StateBlock'] });
mock.module('./src/lib/nav.js', () => ({ go: none, goInstead: none }));
mock.module('./src/lib/theme.js', () => ({ hoverColor: none }));
let view = first;
let chats = loaded([]);
let options = loaded({ projects: [], statuses: [], labels: [] });
const queries = await import('./src/lib/chat-queries.ts');
mock.module('./src/lib/chat-queries.js', () => ({ ...queries, useChatViewQuery: () => view, useChatsQuery: () => chats, useEveryChat: () => [], useTagOptionsQuery: () => options, useBoxStatus: () => undefined, useChatPreviews: none }));
const account = await import('./src/lib/queries.ts');
mock.module('./src/lib/queries.js', () => ({ ...account, useServersQuery: () => loaded([{ kind: 'box', id: 'emma0000001', host: 'emma.example', name: 'Emma', slug: 'emma', avatar: null, machine: true, addedAt: 'now' }]), useOrganizationQuery: () => loaded(undefined) }));
const tanstack = await import('@tanstack/react-query');
mock.module('@tanstack/react-query', () => ({ ...tanstack, useQueryClient: () => new tanstack.QueryClient() }));
`;

function run(code: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', `${page}${code}`], { cwd, stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  expect(result.exitCode).toBe(0);
}

test('the new chat box stays, with the text typed in it, while a failed view or chat list is read again', () => {
  run(`
empty({ 'discussions/ComposerControls': ['ChatControls'], 'discussions/ModelPicker': ['useSentModel'], 'discussions/NewChatPreset': ['PresetChip'], 'discussions/NewChatProject': ['NewChatProject'], 'discussions/NewChatTabs': ['AgentTabs'], 'discussions/PrivateChatView': ['PrivateChatView'] });
mock.module('./src/components/discussions/ChatTop.js', () => ({ CenteredSpinner: show('spinner') }));
mock.module('./src/components/discussions/Composer.js', () => ({ Composer: show('box') }));
const { NewChat } = await import('./src/components/discussions/NewChat.tsx');
const seen = (nextView, nextChats) => { view = nextView; chats = nextChats; shown = []; renderToStaticMarkup(createElement(NewChat)); return shown; };
assert.deepEqual(seen(first, loaded([])), ['spinner']);
assert.deepEqual(seen(failedOnce, loaded([])), ['box']);
assert.deepEqual(seen(readAgain, loaded([])), ['box']);
assert.deepEqual(seen(loaded(NO_CHAT_LIST_VIEW), readAgain), ['box']);
`);
});

test('the sidebar keeps its chats while a failed view or tag list is read again', () => {
  run(`
empty({
  Dropdown: ['PointMenu'], 'ui/LineRow': ['LineRowSkeleton'], 'ui/InlineRename': ['useRenameEdit'],
  'discussions/ChatTop': ['titleOf'],
  'discussions/PinDrag': ['PinItem', 'PinList'],
  'discussions/UnreadFilter': ['UnreadFilter'], 'discussions/PhoneChatTop': ['ChatBar', 'ChatSearchField', 'OtherMatches'], 'shell/PhonePane': ['PhonePane', 'BAR_GAP', 'BAR_ICON_PRESS', 'BarIcon'], 'board/Board': ['Board', 'BoardSkeleton'],
});
mock.module('./src/components/shell/ListPane.js', () => ({ PaneScroll: wrap }));
mock.module('./src/components/discussions/ChatLine.js', () => ({ ChatLine: none, useRowContext: () => ({ servers: [] }) }));
mock.module('./src/components/discussions/ChatSectionHead.js', () => ({ SectionHead: show('chats'), HEAD_TOP: 0, HEAD_BOTTOM: 0 }));
mock.module('./src/components/discussions/SectionDrag.js', () => ({ SectionItem: wrap, SectionList: wrap, sectionHandle: none, useFailedOrder: () => [null, none] }));
chats = loaded([{ id: 'one', agent: 'emma0000001', title: 'one', createdBy: 'ann', shared: 'private', members: [], tags: NO_CHAT_TAGS, pinned: false, manage: true, activity: null, createdAt: 1, updatedAt: 1 }]);
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: show('skeleton'), SkeletonText: none }));
mock.module('./src/components/discussions/ChatViewMenu.js', () => ({ ViewOptions: ({ saved, children }) => children(saved, none, null) }));
const { ChatList } = await import('./src/components/discussions/ChatList.tsx');
const grouped = loaded({ ...NO_CHAT_LIST_VIEW, groupBy: 'project' });
const seen = (nextView, nextOptions) => { view = nextView; options = nextOptions; shown = []; renderToStaticMarkup(createElement(ChatList)); return shown; };
assert.deepEqual(seen(first, first), ['skeleton']);
assert.deepEqual(seen(failedOnce, first), ['chats']);
assert.deepEqual(seen(readAgain, first), ['chats']);
assert.deepEqual(seen(grouped, first), ['skeleton']);
assert.deepEqual(seen(grouped, failedOnce), ['chats']);
assert.deepEqual(seen(grouped, readAgain), ['chats']);
`);
});
