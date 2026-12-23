import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { toConnection, type ConnectionRow } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { clearAccount } from '@metro-labs/client/auth/account';
import type { ChatModel } from '@metro-labs/core/chat';
import { installTestAccount } from '../../../packages/client/test/account-fixture.js';
import { modelMenu, type MenuInput, type ModelMenu } from '../src/lib/chat-model-menu.ts';
import { favoriteModel, orderFavorites } from '../src/lib/chat-queries.ts';
import type { ListRead } from '../src/lib/model-lists.ts';
import { orgKey } from '../src/lib/queries.ts';

const CODEX = 'connCodex01';
const ROUTER = 'connRouter1';
const GONE = 'connGone001';

const conn = (raw: Record<string, unknown>): ConnectionRow => {
  const row = toConnection(raw);
  if (row === null) throw new Error('bad row');
  return row;
};
const option = (id: string, zdr: boolean | null = null): ModelOption => ({ id, name: id, price: '', zdr });
const ready = (...ids: string[]): ListRead => ({ data: ids.map((id) => option(id, id !== 'meta/llama')), failed: false, retry: () => undefined });
const LOADING: ListRead = { data: undefined, failed: false, retry: () => undefined };
const FAILED: ListRead = { data: undefined, failed: true, retry: () => undefined };

const CONNECTIONS = [
  conn({ id: CODEX, provider: 'codex', label: 'ChatGPT Pro' }),
  conn({ id: ROUTER, provider: 'openrouter', label: 'OpenRouter', zdr: true }),
  conn({ id: GONE, provider: 'anthropic', label: 'Old key', signedOut: true }),
];
const LISTS = new Map([[CODEX, ready('gpt-6.2', 'gpt-6.3')], [ROUTER, ready('anthropic/claude-opus-5', 'qwen/qwen-free', 'meta/llama')]]);
const ROUTE = { connection: CODEX, model: 'gpt-6.2' };
const OPUS = { connection: ROUTER, model: 'anthropic/claude-opus-5' };
const NEW = { connection: CODEX, model: 'gpt-6.3' };

const input = (favorites: readonly ChatModel[] | null, extra: Partial<MenuInput> = {}): MenuInput => ({ connections: CONNECTIONS, lists: LISTS, pick: null, route: ROUTE, routeName: 'GPT-6.2', query: '', zdrOnly: false, favorites, ...extra });
const ids = (menu: ModelMenu): string[] => menu.rows.map((row) => row.id);
const groupIds = (menu: ModelMenu): string[][] => menu.groups.map((group) => (group.pane.kind === 'models' ? group.pane.rows.map((row) => row.id) : [group.pane.kind]));

describe('favorite models in the model menu', () => {
  test('keeps favorite order without removing or double counting any rows in All models', () => {
    const menu = modelMenu(input([OPUS, NEW]));
    expect(menu.favorites).toEqual({ kind: 'models', rows: [expect.objectContaining({ id: OPUS.model, favorite: true, from: 'OpenRouter' }), expect.objectContaining({ id: NEW.model, favorite: true, from: 'ChatGPT Pro' })] });
    expect(groupIds(menu)).toEqual([['gpt-6.2', 'gpt-6.3'], ['anthropic/claude-opus-5', 'qwen/qwen-free']]);
    expect(menu.count).toBe(4);
    expect(menu.rows.filter((row) => row.favorite).length).toBe(2);
  });

  test('default and selection are identical in favorites and in the catalog', () => {
    const menu = modelMenu(input([ROUTE, NEW], { pick: NEW }));
    expect(menu.favorites).toEqual({ kind: 'models', rows: menu.rows.slice(0, 2) });
    expect(menu.rows.slice(0, 2).map((row) => [row.id, row.main, row.selected])).toEqual([['gpt-6.2', true, false], ['gpt-6.3', false, true]]);
  });

  test('names the account on every row, including both copies of the same model', () => {
    const lists = new Map(LISTS);
    lists.set(ROUTER, ready('gpt-6.3'));
    const menu = modelMenu(input([NEW], { lists }));
    expect(menu.rows.map((row) => row.from)).toEqual(['ChatGPT Pro', 'ChatGPT Pro', 'OpenRouter']);
    expect(menu.favorites).toEqual({ kind: 'models', rows: [expect.objectContaining({ id: NEW.model, from: 'ChatGPT Pro' })] });
  });

  test('nothing shows while the favorites are not known, and the section waits for the lists of its accounts', () => {
    const unknown = modelMenu(input(null));
    expect([unknown.favorites, unknown.lead, unknown.rows, groupIds(unknown)]).toEqual([null, null, [], [['loading'], ['loading']]]);
    const waiting = modelMenu(input([OPUS, NEW], { lists: new Map([[CODEX, LISTS.get(CODEX) as ListRead], [ROUTER, LOADING]]) }));
    expect([waiting.favorites, groupIds(waiting), waiting.count]).toEqual([{ kind: 'loading' }, [['gpt-6.2', 'gpt-6.3'], ['loading']], null]);
  });

  test('keeps a signed-out favorite and its selection without needing a model list for that account', () => {
    const pick = { connection: GONE, model: 'claude-opus-5' };
    const menu = modelMenu(input([pick], { pick }));
    expect(menu.favorites).toEqual({ kind: 'models', rows: [expect.objectContaining({ id: pick.model, account: GONE, from: 'Old key', selected: true, favorite: true })] });
    expect(menu.rows.filter((row) => row.selected).map((row) => row.id)).toEqual([pick.model]);
  });

  test('a favorite whose account failed, went away or no longer lists the model is left out, and no favorite means no section', () => {
    const failed = modelMenu(input([OPUS, NEW], { lists: new Map([[CODEX, LISTS.get(CODEX) as ListRead], [ROUTER, FAILED]]) }));
    expect(failed.favorites).toEqual({ kind: 'models', rows: [expect.objectContaining({ id: NEW.model })] });
    const gone = modelMenu(input([{ connection: 'connUnknown', model: 'x' }, { connection: CODEX, model: 'gpt-5-retired' }]));
    expect([gone.favorites, ids(gone)]).toEqual([null, ['gpt-6.2', 'gpt-6.3', 'anthropic/claude-opus-5', 'qwen/qwen-free']]);
    expect(modelMenu(input([])).favorites).toBeNull();
  });

  test('a search shows no section: a favorite is found in its account with its star', () => {
    const menu = modelMenu(input([OPUS], { query: 'opus' }));
    expect([menu.favorites, ids(menu), menu.rows[0]?.favorite]).toEqual([null, ['anthropic/claude-opus-5'], true]);
  });

  test('the ZDR filter hides a favorite of an account without ZDR, and of a model without a ZDR endpoint', () => {
    const menu = modelMenu(input([NEW, OPUS, { connection: ROUTER, model: 'meta/llama' }], { zdrOnly: true }));
    expect([menu.favorites, groupIds(menu)]).toEqual([{ kind: 'models', rows: [expect.objectContaining({ id: OPUS.model })] }, [['anthropic/claude-opus-5', 'qwen/qwen-free']]]);
  });
});

describe('starring a model', () => {
  const realFetch = globalThis.fetch;
  const key = (): string[] => orgKey('chat-view', 'favorites');
  let client: QueryClient;
  let sent: unknown[] = [];

  function answer(status: number, body: unknown, gate: Promise<void> = Promise.resolve()): void {
    sent = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      await gate;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  }

  beforeEach(() => {
    installTestAccount();
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    client.setQueryData(key(), [OPUS]);
  });
  afterEach(() => {
    client.clear();
    globalThis.fetch = realFetch;
    clearAccount();
  });

  test('shows at once, sends one model and a yes or no, and keeps what metro.box answers', async () => {
    let open: () => void = () => undefined;
    answer(200, { favorites: [OPUS, NEW, ROUTE] }, new Promise((resolve) => { open = resolve; }));
    const saving = favoriteModel(client, NEW, true);
    await Bun.sleep(0);
    expect(client.getQueryData(key())).toEqual([OPUS, NEW]);
    open();
    await saving;
    expect(sent).toEqual([{ ...NEW, favorite: true }]);
    expect(client.getQueryData(key())).toEqual([OPUS, NEW, ROUTE]);
    answer(200, { favorites: [NEW, ROUTE] });
    await favoriteModel(client, OPUS, false);
    expect([sent, client.getQueryData(key())]).toEqual([[{ ...OPUS, favorite: false }], [NEW, ROUTE]]);
  });

  test('puts the list back and says so when the save is refused', async () => {
    answer(409, { error: 'A person keeps 50 favorite models at most. Remove one first.' });
    expect(favoriteModel(client, NEW, true)).rejects.toThrow('A person keeps 50 favorite models at most.');
    await Bun.sleep(0);
    expect(client.getQueryData(key())).toEqual([OPUS]);
  });

  test('a new order shows at once, keeps a favorite the menu hides in its place, and keeps what metro.box answers', async () => {
    client.setQueryData(key(), [OPUS, NEW, ROUTE]);
    let open: () => void = () => undefined;
    answer(200, { favorites: [ROUTE, NEW, OPUS] }, new Promise((resolve) => { open = resolve; }));
    const saving = orderFavorites(client, [ROUTE, OPUS]);
    await Bun.sleep(0);
    expect(client.getQueryData(key())).toEqual([ROUTE, NEW, OPUS]);
    open();
    await saving;
    expect(sent).toEqual([{ order: [ROUTE, NEW, OPUS] }]);
    answer(200, { favorites: [OPUS, NEW] });
    await orderFavorites(client, [OPUS, NEW]);
    expect([sent, client.getQueryData(key())]).toEqual([[{ order: [ROUTE, OPUS, NEW] }], [OPUS, NEW]]);
  });

  test('a favorite removed on another device a moment before the drop takes no place in the new order', async () => {
    client.setQueryData(key(), [OPUS, ROUTE]);
    answer(200, { favorites: [ROUTE, OPUS] });
    await orderFavorites(client, [NEW, ROUTE, OPUS]);
    expect(sent).toEqual([{ order: [ROUTE, OPUS] }]);
  });

  test('a new order that metro.box refuses puts the old order back', async () => {
    client.setQueryData(key(), [OPUS, NEW]);
    answer(503, { error: 'metro.box is busy.' });
    expect(orderFavorites(client, [NEW, OPUS])).rejects.toThrow('metro.box is busy.');
    await Bun.sleep(0);
    expect(client.getQueryData(key())).toEqual([OPUS, NEW]);
  });
});
