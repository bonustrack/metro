import { beforeEach, describe, expect, test } from 'bun:test';
import type { TurnChoice, TurnView } from '@metro-labs/client/api/chat-turns';
import { toConnection, type ConnectionRow } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { configurePlatform, memoryKeyValue, writeItem } from '@metro-labs/client/platform';
import { chatChoiceOf, keepModel, modelAllowed, modelFor, modelOf } from '../src/lib/chat-choice.ts';
import { keepEffort } from '../src/lib/chat-effort.ts';
import { pickedModelView } from '../src/lib/chat-model.ts';
import { defaultItem, firstAt, menuStep, modelMenu, openTab, SEARCH_FROM, tabsOf, type MenuInput, type ModelMenu, type ReadyMenu } from '../src/lib/chat-model-menu.ts';
import { rememberSend } from '../src/lib/chat-sends.ts';
import { TurnWatch, type TurnApi } from '../src/lib/chat-turn.ts';
import type { ListRead } from '../src/lib/model-lists.ts';

const CODEX = 'connCodex01';
const CODEX_TWO = 'connCodex02';
const ROUTER = 'connRouter1';
const GONE = 'connGone001';
const PICK = { connection: CODEX, model: 'gpt-6.3' };

const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.353', owner: null, ...extra });
const conn = (raw: Record<string, unknown>): ConnectionRow => {
  const row = toConnection(raw);
  if (row === null) throw new Error('bad row');
  return row;
};
const option = (id: string, name = id, zdr: boolean | null = null): ModelOption => ({ id, name, price: '', zdr });
const ready = (data: ModelOption[]): ListRead => ({ data, failed: false });

const CONNECTIONS = [
  conn({ id: CODEX, provider: 'codex', label: 'ChatGPT Pro' }),
  conn({ id: ROUTER, provider: 'openrouter', label: 'OpenRouter', zdr: true }),
  conn({ id: GONE, provider: 'anthropic', label: 'Old key', signedOut: true }),
];

const input = (extra: Partial<MenuInput>): MenuInput => ({ connections: CONNECTIONS, failed: false, lists: new Map(), pick: null, query: '', tab: null, route: null, ...extra });
const readyOf = (menu: ModelMenu): ReadyMenu => {
  if (menu.state !== 'ready') throw new Error('not ready');
  return menu;
};

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

describe('the model picked for a chat', () => {
  test('is kept per chat in this browser, and Default or a broken value keeps nothing', () => {
    expect(modelOf('chatAAAAAAA')).toBeNull();
    keepModel('chatAAAAAAA', PICK);
    expect(modelOf('chatAAAAAAA')).toEqual(PICK);
    expect(modelOf('chatBBBBBBB')).toBeNull();
    keepModel('chatAAAAAAA', null);
    expect(modelOf('chatAAAAAAA')).toBeNull();
    for (const bad of ['{', '"x"', JSON.stringify({ connection: CODEX, model: 'a\nb' }), JSON.stringify({ connection: 'short', model: 'm' })]) {
      writeItem('metro.chat.model:chatCCCCCCC', bad);
      expect(modelOf('chatCCCCCCC')).toBeNull();
    }
  });

  test('can be picked only on a live box from beta.353, and an unknown version never hides it', () => {
    expect(modelAllowed(undefined)).toBe(false);
    expect(modelAllowed(status({}))).toBe(true);
    expect(modelAllowed(status({ version: null }))).toBe(true);
    expect(modelAllowed(status({ version: '0.1.0-beta.352' }))).toBe(false);
    expect(modelAllowed(status({ state: 'offline' }))).toBe(false);
    expect(modelFor(status({ version: '0.1.0-beta.352' }), PICK)).toBeNull();
    expect(modelFor(status({}), PICK)).toEqual(PICK);
  });

  test('travels with the effort on every turn the page starts, and Default sends nothing', async () => {
    expect(chatChoiceOf('chatAAAAAAA')).toEqual({});
    keepModel('chatAAAAAAA', PICK);
    keepEffort('chatAAAAAAA', 'high');
    expect(chatChoiceOf('chatAAAAAAA')).toEqual({ effort: 'high', model: PICK });
    const sent: TurnChoice[] = [];
    const done = (): TurnView => ({ seq: 1, delivery: 'saved', events: [], parts: null, done: true, state: 'done', error: null, answers: null, queued: null });
    const api: TurnApi = {
      send: (_host, _ticket, _text, choice) => { sent.push(choice ?? {}); return Promise.resolve({ turn: 't', queued: false }); },
      poll: () => Promise.resolve(done()),
      stop: () => Promise.resolve(),
      renew: () => Promise.resolve('view'),
      upload: () => Promise.resolve(),
      resend: () => Promise.resolve('fresh'),
    };
    rememberSend('msgModel001', 'send-ticket', 'hi');
    await new TurnWatch({ api, host: 'box.ts.net', chat: 'chatAAAAAAA', message: 'msgModel001', sentAt: Date.now(), ticket: () => 'view', choice: () => chatChoiceOf('chatAAAAAAA'), onChange: () => undefined, onDone: () => undefined, onStopFailed: () => undefined, signal: new AbortController().signal }).run();
    expect(sent).toEqual([{ effort: 'high', model: PICK }]);
  });

  test('reads with its own account, name and ZDR once both are known, and steps aside when its account left the route or is signed out', () => {
    const read = { pick: PICK, connections: CONNECTIONS, failed: false, options: [option('gpt-6.3', 'GPT-6.3')], optionsSettled: true };
    expect(pickedModelView(read)).toEqual({ kind: 'shown', label: 'GPT-6.3', provider: 'codex', zdr: false });
    expect(pickedModelView({ ...read, pick: { connection: ROUTER, model: 'gpt-6.3' } })).toEqual({ kind: 'shown', label: 'GPT-6.3', provider: 'openrouter', zdr: true });
    expect(pickedModelView({ ...read, connections: undefined })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined, optionsSettled: false })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined })).toEqual({ kind: 'shown', label: 'gpt-6.3', provider: 'codex', zdr: false });
    expect(pickedModelView({ ...read, pick: { connection: 'connNowhere', model: 'x' } })).toEqual({ kind: 'gone' });
    expect(pickedModelView({ ...read, pick: { connection: GONE, model: 'claude' } })).toEqual({ kind: 'resting' });
    expect(pickedModelView({ ...read, connections: undefined, failed: true })).toEqual({ kind: 'shown', label: 'GPT-6.3', provider: null, zdr: false });
  });
});

describe('the model menu', () => {
  const lists = new Map([[CODEX, ready([option('gpt-6.2-astra', 'GPT-6.2-Astra'), option('gpt-6.3', 'GPT-6.3')])], [ROUTER, ready([option('anthropic/claude-opus-5', 'Anthropic: Claude Opus 5', true), option('meta/llama', 'Meta: Llama', false)])]]);

  test('has one tab per signed-in account of the route, told apart by their own label, and marks ZDR only where the account says so', () => {
    const twins = [conn({ id: CODEX, provider: 'codex', label: 'Codex (ChatGPT)', account: 'less@example.com' }), conn({ id: CODEX_TWO, provider: 'codex', label: 'Codex (ChatGPT)', account: 'team@example.com' }), ...CONNECTIONS.slice(1)];
    expect(tabsOf(twins)).toEqual([
      { id: CODEX, provider: 'codex', title: 'Codex (ChatGPT)', detail: 'less@example.com', zdr: false },
      { id: CODEX_TWO, provider: 'codex', title: 'Codex (ChatGPT)', detail: 'team@example.com', zdr: false },
      { id: ROUTER, provider: 'openrouter', title: 'OpenRouter', detail: null, zdr: true },
    ]);
    const unnamed = [conn({ id: CODEX, provider: 'codex', label: 'Codex' }), conn({ id: CODEX_TWO, provider: 'codex', label: 'Codex' })];
    expect(tabsOf(unnamed).map((tab) => tab.detail)).toEqual(['Account 1', 'Account 2']);
    expect(tabsOf([conn({ id: 'connBedrock', provider: 'bedrock', label: 'AWS', zdr: false }), conn({ id: 'connAnthro1', provider: 'anthropic', label: 'Claude', subscription: true })]).map((tab) => tab.zdr)).toEqual([false, false]);
  });

  test("opens on the pick's account, else the route's, and Default is the first choice", () => {
    const tabs = tabsOf(CONNECTIONS);
    expect(openTab(tabs, { connection: ROUTER, model: 'x' }, CODEX)).toBe(ROUTER);
    expect(openTab(tabs, null, ROUTER)).toBe(ROUTER);
    expect(openTab(tabs, { connection: GONE, model: 'x' }, null)).toBe(CODEX);
    expect(defaultItem('GPT-6.2-Astra')).toBe('Default: GPT-6.2-Astra');
    expect(defaultItem(null)).toBe('Default');
  });

  test("a tab lists only its account's models, the pick checked, with zero data retention models only on a ZDR account", () => {
    const menu = readyOf(modelMenu(input({ lists, pick: PICK, route: ROUTER })));
    expect([menu.tab, menu.searching, menu.rows]).toEqual([CODEX, false, [{ account: CODEX, id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', selected: false }, { account: CODEX, id: 'gpt-6.3', name: 'GPT-6.3', selected: true }]]);
    expect(firstAt(menu)).toBe(2);
    const router = readyOf(modelMenu(input({ lists, tab: ROUTER })));
    expect([router.rows.map((row) => row.name), firstAt(router)]).toEqual([['Claude Opus 5'], 0]);
  });

  test('never shows an empty tab: placeholders while its list loads, a line when it fails, and the route read too', () => {
    expect(modelMenu(input({ connections: undefined }))).toEqual({ state: 'loading' });
    expect(modelMenu(input({ connections: undefined, failed: true }))).toEqual({ state: 'failed' });
    expect(readyOf(modelMenu(input({}))).groups.map((g) => g.pane.kind)).toEqual(['loading']);
    expect(readyOf(modelMenu(input({ tab: ROUTER, lists: new Map([[ROUTER, { data: undefined, failed: true }]]) }))).groups.map((g) => g.pane.kind)).toEqual(['failed']);
    expect(readyOf(modelMenu(input({ connections: [CONNECTIONS[2] as ConnectionRow] }))).tabs).toEqual([]);
  });

  test('a search past a dozen models looks in every account, tabs aside, and says when nothing matches', () => {
    const many = new Map([[CODEX, ready([...Array.from({ length: SEARCH_FROM }, (_, at) => option(`gpt-${String(at)}`)), option('gpt-6.3', 'GPT-6.3')])], [ROUTER, ready([option('anthropic/claude-opus-5', 'Anthropic: Claude Opus 5', true)])]]);
    const searched = readyOf(modelMenu(input({ lists: many, query: 'opus', tab: CODEX })));
    expect([searched.searchable, searched.searching, searched.groups.map((g) => g.tab.id), searched.rows.map((r) => r.id)]).toEqual([true, true, [ROUTER], ['anthropic/claude-opus-5']]);
    expect(readyOf(modelMenu(input({ lists: many, query: 'nothing like this' }))).noMatch).toBe(true);
    expect(readyOf(modelMenu(input({ lists }))).searchable).toBe(false);
  });

  test('Up and Down move in the list with Default first, Left and Right change the account, Enter picks and Escape closes', () => {
    const menu = readyOf(modelMenu(input({ lists, pick: PICK })));
    expect(menuStep(menu, 2, 'ArrowUp')).toEqual({ kind: 'move', tab: CODEX, at: 1 });
    expect(menuStep(menu, 0, 'ArrowUp')).toEqual({ kind: 'move', tab: CODEX, at: 0 });
    expect(menuStep(menu, 2, 'ArrowDown')).toEqual({ kind: 'move', tab: CODEX, at: 2 });
    expect(menuStep(menu, 1, 'ArrowRight')).toEqual({ kind: 'move', tab: ROUTER, at: 1 });
    expect(menuStep(menu, 1, 'ArrowLeft')).toEqual({ kind: 'move', tab: CODEX, at: 1 });
    expect(menuStep(menu, 1, 'Enter')).toEqual({ kind: 'pick', pick: { connection: CODEX, model: 'gpt-6.2-astra' } });
    expect(menuStep(menu, 0, 'Enter')).toEqual({ kind: 'pick', pick: null });
    expect(menuStep(menu, 9, 'Enter')).toEqual({ kind: 'pick', pick: PICK });
    expect(menuStep(menu, 1, 'Escape')).toEqual({ kind: 'close' });
    expect(menuStep(menu, 1, 'a')).toBeNull();
    const searching = readyOf(modelMenu(input({ lists, query: 'gpt' })));
    expect(menuStep(searching, 1, 'ArrowRight')).toBeNull();
  });
});
