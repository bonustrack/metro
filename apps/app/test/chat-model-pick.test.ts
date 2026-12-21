import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { TurnChoice } from '@metro-labs/client/api/chat-turns';
import { toConnection, toModelSettings, type ConnectionRow, type ModelSettings } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { configurePlatform, memoryKeyValue, writeItem } from '@metro-labs/client/platform';
import { chatChoiceOf, choiceLabel, choiceMode, keepModel, modelAllowed, modelFor, modelOf, sameModel } from '../src/lib/chat-choice.ts';
import { keepEffort } from '../src/lib/chat-effort.ts';
import { pickedModelView } from '../src/lib/chat-model.ts';
import { accountName, chatConnections, choiceStep, withBoxRunner, cursorAt, modelMenu, rowChoice, type Account, type KeyState, type MenuInput, type MenuRow } from '../src/lib/chat-model-menu.ts';
import { rememberSend } from '../src/lib/chat-sends.ts';
import { TurnWatch } from '../src/lib/chat-turn.ts';
import type { ListRead } from '../src/lib/model-lists.ts';
import { turnApi } from './chat-fixtures.ts';

mock.module('react-native', () => ({ Platform: { OS: 'web' } }));
const { TOGGLE, menuKey } = await import('../src/lib/menu-keys.ts');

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
const option = (id: string, name = id, zdr: boolean | null = null, extra: Partial<ModelOption> = {}): ModelOption => ({ id, name, price: '', zdr, ...extra });
const ready = (data: ModelOption[]): ListRead => ({ data, failed: false, retry: () => undefined });
const loading: ListRead = { data: undefined, failed: false, retry: () => undefined };

const CONNECTIONS = [
  conn({ id: CODEX, provider: 'codex', label: 'ChatGPT Pro' }),
  conn({ id: ROUTER, provider: 'openrouter', label: 'OpenRouter', zdr: true }),
  conn({ id: GONE, provider: 'anthropic', label: 'Old key', signedOut: true }),
];

const ROUTE = { connection: CODEX, model: 'gpt-6.2-astra' };
const input = (extra: Partial<MenuInput>): MenuInput => ({ connections: CONNECTIONS, lists: new Map(), pick: null, route: ROUTE, routeName: 'GPT-6.2-Astra', query: '', zdrOnly: false, favorites: [], ...extra });
const accountsOf = (connections: ConnectionRow[]): Account[] => modelMenu(input({ connections })).groups.map((group) => group.account);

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

  test('can be picked whatever the box does; only a box known to be older than beta.353 takes no pick', () => {
    expect(modelAllowed(undefined)).toBe(true);
    expect(modelAllowed(status({}))).toBe(true);
    expect(modelAllowed(status({ version: null }))).toBe(true);
    expect(modelAllowed(status({ version: '0.1.0-beta.352' }))).toBe(false);
    expect(modelAllowed(status({ state: 'offline', version: null }))).toBe(true);
    expect(modelFor(status({ version: '0.1.0-beta.352' }), PICK)).toBeNull();
    expect(modelFor(status({}), PICK)).toEqual(PICK);
  });

  test('travels with the effort on every turn the page starts, and Default sends nothing', async () => {
    expect(chatChoiceOf('chatAAAAAAA')).toEqual({});
    keepModel('chatAAAAAAA', PICK);
    keepEffort('chatAAAAAAA', 'high');
    expect(chatChoiceOf('chatAAAAAAA')).toEqual({ effort: 'high', model: PICK });
    const sent: TurnChoice[] = [];
    const api = turnApi({ send: (_host, _ticket, _text, choice) => { sent.push(choice ?? {}); return Promise.resolve({ turn: 't', queued: false }); } });
    rememberSend('msgModel001', 'send-ticket', 'hi');
    await new TurnWatch({ api, host: 'box.ts.net', chat: 'chatAAAAAAA', message: 'msgModel001', sentAt: Date.now(), ticket: () => 'view', choice: () => chatChoiceOf('chatAAAAAAA'), onChange: () => undefined, onDone: () => undefined, onStopFailed: () => undefined, signal: new AbortController().signal }).run();
    expect(sent).toEqual([{ effort: 'high', model: PICK }]);
  });

  test('reads with its own account, name and ZDR once both are known, and steps aside when its account left the route or is signed out', () => {
    const read = { pick: PICK, connections: CONNECTIONS, failed: false, options: [option('gpt-6.3', 'GPT-6.3')], optionsSettled: true };
    expect(pickedModelView(read)).toEqual({ kind: 'shown', label: 'GPT-6.3', zdr: false });
    expect(pickedModelView({ ...read, pick: { connection: ROUTER, model: 'gpt-6.3' } })).toEqual({ kind: 'shown', label: 'GPT-6.3', zdr: true });
    expect(pickedModelView({ ...read, connections: undefined })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined, optionsSettled: false })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined })).toEqual({ kind: 'shown', label: 'gpt-6.3', zdr: false });
    expect(pickedModelView({ ...read, pick: { connection: 'connNowhere', model: 'x' } })).toEqual({ kind: 'gone' });
    expect(pickedModelView({ ...read, pick: { connection: GONE, model: 'claude' } })).toEqual({ kind: 'resting' });
    expect(pickedModelView({ ...read, connections: undefined, failed: true })).toEqual({ kind: 'shown', label: 'GPT-6.3', zdr: false });
  });
});

describe('the model menu', () => {
  const codexList = ready([option('gpt-6.2-astra', 'GPT-6.2-Astra', null, { context: '400K context' }), option('gpt-6.3', 'GPT-6.3', null, { context: '1.05M context' })]);
  const routerList = ready([
    option('anthropic/claude-opus-5', 'Anthropic: Claude Opus 5', true, { context: '200K context', price: '$3 in · $15 out per 1M' }),
    option('meta/llama', 'Meta: Llama', false, { price: 'Free' }),
    option('qwen/qwen-free', 'Qwen: Free model', true, { price: 'Free' }),
    option('mystery/model', 'Mystery', null),
  ]);
  const lists = new Map([[CODEX, codexList], [ROUTER, routerList]]);
  const shape = (row: MenuRow) => [row.account, row.id, row.name, row.context, row.main, row.selected];

  test('lists every signed-in account of the route in one list, tells twins apart by their own label, and marks ZDR only on an OpenRouter account that has it on', () => {
    const twins = [conn({ id: CODEX, provider: 'codex', label: 'Codex (ChatGPT)', account: 'less@example.com' }), conn({ id: CODEX_TWO, provider: 'codex', label: 'Codex (ChatGPT)', account: 'team@example.com' }), ...CONNECTIONS.slice(1)];
    expect(accountsOf(twins)).toEqual([
      { id: CODEX, title: 'Codex (ChatGPT)', detail: 'less@example.com', zdr: false },
      { id: CODEX_TWO, title: 'Codex (ChatGPT)', detail: 'team@example.com', zdr: false },
      { id: ROUTER, title: 'OpenRouter', detail: null, zdr: true },
    ]);
    expect(accountsOf(twins).map(accountName)).toEqual(['Codex (ChatGPT) · less@example.com', 'Codex (ChatGPT) · team@example.com', 'OpenRouter']);
    const unnamed = [conn({ id: CODEX, provider: 'codex', label: 'Codex' }), conn({ id: CODEX_TWO, provider: 'codex', label: 'Codex' })];
    expect(accountsOf(unnamed).map((account) => account.detail)).toEqual(['Account 1', 'Account 2']);
    expect(accountsOf([conn({ id: 'connBedrock', provider: 'bedrock', label: 'AWS', zdr: true }), conn({ id: 'connAnthro1', provider: 'anthropic', label: 'Claude', subscription: true, zdr: true })]).map((account) => account.zdr)).toEqual([false, false]);
  });

  test('a header shows over each account when there are several, and over a ZDR account even alone', () => {
    expect(modelMenu(input({ lists })).groups.map((group) => group.head)).toEqual([true, true]);
    expect(modelMenu(input({ connections: [CONNECTIONS[0] as ConnectionRow] })).groups.map((group) => group.head)).toEqual([false]);
    expect(modelMenu(input({ connections: [CONNECTIONS[1] as ConnectionRow, CONNECTIONS[2] as ConnectionRow] })).groups.map((group) => group.head)).toEqual([true]);
  });

  test("the route's main model is tagged Default and chosen when nothing is picked, rows keep the list's order with their context size, and a ZDR account lists only its models with a ZDR endpoint", () => {
    expect(modelMenu(input({ lists })).rows.map(shape)).toEqual([
      [CODEX, 'gpt-6.2-astra', 'GPT-6.2-Astra', '400K', true, true],
      [CODEX, 'gpt-6.3', 'GPT-6.3', '1.05M', false, false],
      [ROUTER, 'anthropic/claude-opus-5', 'Claude Opus 5', '200K', false, false],
      [ROUTER, 'qwen/qwen-free', 'Free model', '', false, false],
      [ROUTER, 'mystery/model', 'Mystery', '', false, false],
    ]);
    expect(modelMenu(input({ lists, pick: PICK })).rows.slice(0, 2).map(shape)).toEqual([
      [CODEX, 'gpt-6.2-astra', 'GPT-6.2-Astra', '400K', true, false],
      [CODEX, 'gpt-6.3', 'GPT-6.3', '1.05M', false, true],
    ]);
    expect(modelMenu(input({ lists })).rows.map((row) => row.label)).toEqual(['GPT-6.2-Astra, Default, 400K context', 'GPT-6.3, 1.05M context', 'Claude Opus 5, 200K context', 'Free model', 'Mystery']);
    expect(modelMenu(input({ lists, route: null })).rows.some((row) => row.main || row.selected)).toBe(false);
  });

  test('picking the Default-tagged model saves Default, and any other row saves its account and model', () => {
    const [main, other, router] = modelMenu(input({ lists })).rows;
    expect([main, other, router].map((row) => (row === undefined ? 'missing' : rowChoice(row)))).toEqual([null, PICK, { connection: ROUTER, model: 'anthropic/claude-opus-5' }]);
    expect(modelMenu(input({ lists })).lead).toBeNull();
  });

  test("Default stays reachable when the route's model is not in the list: its own Default row comes first, named like the button", () => {
    const signedOut = { connection: GONE, model: 'claude-opus-5' };
    const away = modelMenu(input({ lists, pick: PICK, route: signedOut, routeName: 'Claude Opus 5' }));
    expect(away.lead).toEqual({ account: GONE, id: 'claude-opus-5', name: 'Claude Opus 5', context: '', main: true, selected: false, label: 'Claude Opus 5, Default', favorite: false, from: null });
    expect([away.rows[0] === away.lead, away.rows.length, away.rows.filter((row) => row.main).length, away.start]).toEqual([true, 6, 1, 2]);
    expect(away.rows.map(rowChoice)[0]).toBeNull();
    expect([modelMenu(input({ lists, route: signedOut, routeName: 'Claude Opus 5' })).lead?.selected, modelMenu(input({ lists, route: signedOut, routeName: 'Claude Opus 5' })).start]).toEqual([true, 0]);
    const typed = modelMenu(input({ lists, route: { connection: CODEX, model: 'gpt-typed' }, routeName: 'gpt-typed' }));
    expect([typed.lead?.id, typed.lead?.selected, typed.rows.map((row) => row.id).slice(0, 3)]).toEqual(['gpt-typed', true, ['gpt-typed', 'gpt-6.2-astra', 'gpt-6.3']]);
    const failed = new Map([[CODEX, { data: undefined, failed: true, retry: () => undefined }], [ROUTER, routerList]]);
    expect(modelMenu(input({ lists: failed })).lead?.id).toBe('gpt-6.2-astra');
  });

  test('the Default row waits for the route list and its name, and never shows in a search or behind the ZDR filter', () => {
    expect(modelMenu(input({ lists: new Map([[ROUTER, routerList]]), route: { connection: CODEX, model: 'gpt-typed' } })).lead).toBeNull();
    expect(modelMenu(input({ lists, route: { connection: CODEX, model: 'gpt-typed' }, routeName: null })).lead).toBeNull();
    expect(modelMenu(input({ lists, route: { connection: CODEX, model: 'gpt-typed' }, query: 'gpt' })).lead).toBeNull();
    expect(modelMenu(input({ lists, route: { connection: GONE, model: 'claude-opus-5' }, zdrOnly: true })).lead).toBeNull();
    expect(modelMenu(input({ lists, route: { connection: ROUTER, model: 'meta/llama' }, zdrOnly: true })).lead?.id).toBe('meta/llama');
  });

  test('leaves out a Gemini account only on a box that says it has no runner, so a Gemini pick there steps aside', () => {
    const gemini = conn({ id: 'connGemini1', provider: 'gemini', label: 'Gemini' });
    const connections = [...CONNECTIONS, gemini];
    const ids = (runner: boolean | null): string[] => chatConnections({ connections, runner }).map((c) => c.id);
    expect(ids(false)).toEqual([CODEX, ROUTER, GONE]);
    expect(ids(true)).toEqual([CODEX, ROUTER, GONE, 'connGemini1']);
    expect(ids(null)).toEqual([CODEX, ROUTER, GONE, 'connGemini1']);
    const pick = { connection: 'connGemini1', model: 'gemini-4-neon' };
    expect(pickedModelView({ pick, connections: chatConnections({ connections, runner: false }), failed: false, options: [], optionsSettled: true }).kind).toBe('gone');
  });

  test("takes the runner flag from the box's own answer beside the organization's setup, and knows nothing until the box answers", () => {
    const shared = toModelSettings({ route: CODEX, connections: [] });
    const box = (runner: unknown): ModelSettings => toModelSettings({ route: CODEX, connections: [], runner });
    expect(withBoxRunner(shared, box(false))?.runner).toBe(false);
    expect(withBoxRunner(shared, box(true))?.runner).toBe(true);
    expect(withBoxRunner(shared, undefined)?.runner).toBeNull();
    expect(withBoxRunner(undefined, box(false))?.runner).toBe(false);
    expect(withBoxRunner(undefined, undefined)).toBeUndefined();
  });

  test('never shows an empty account: placeholders while its list loads, a line when it fails, and says when no account is signed in', () => {
    expect(modelMenu(input({})).groups.map((g) => g.pane.kind)).toEqual(['loading', 'loading']);
    expect(modelMenu(input({ lists: new Map([[CODEX, codexList], [ROUTER, { data: undefined, failed: true, retry: () => undefined }]]) })).groups.map((g) => g.pane.kind)).toEqual(['models', 'failed']);
    const none = modelMenu(input({ connections: [CONNECTIONS[2] as ConnectionRow] }));
    expect([none.groups, none.noAccount]).toEqual([[], true]);
    expect(modelMenu(input({})).noAccount).toBe(false);
  });

  test('the search looks in every account, waits while a list loads, and says no match only once all have settled', () => {
    const searched = modelMenu(input({ lists, query: 'opus' }));
    expect([searched.searching, searched.groups.map((g) => g.account.id), searched.rows.map((r) => r.id), searched.noMatch]).toEqual([true, [ROUTER], ['anthropic/claude-opus-5'], false]);
    const half = modelMenu(input({ lists: new Map([[CODEX, codexList], [ROUTER, loading]]), query: 'nothing like this' }));
    expect([half.noMatch, half.rows, half.groups.map((g) => [g.account.id, g.pane.kind])]).toEqual([false, [], [[CODEX, 'loading'], [ROUTER, 'loading']]]);
    expect(modelMenu(input({ lists, query: 'nothing like this' })).noMatch).toBe(true);
    expect(modelMenu(input({ lists, pick: PICK, query: 'gpt' })).rows.map((r) => [r.id, r.selected])).toEqual([['gpt-6.2-astra', false], ['gpt-6.3', true]]);
  });

  test('the ZDR filter is offered only when it would hide an account, keeps only the ZDR accounts, in the search too, and is ignored otherwise', () => {
    expect(modelMenu(input({ lists })).zdrFilter).toBe(true);
    expect(modelMenu(input({ connections: [CONNECTIONS[0] as ConnectionRow] })).zdrFilter).toBe(false);
    expect(modelMenu(input({ connections: [CONNECTIONS[1] as ConnectionRow, CONNECTIONS[2] as ConnectionRow] })).zdrFilter).toBe(false);
    const zdr = modelMenu(input({ lists, pick: PICK, zdrOnly: true }));
    expect([zdr.groups.map((g) => g.account.id), zdr.rows.map((r) => r.id), zdr.start]).toEqual([[ROUTER], ['anthropic/claude-opus-5', 'qwen/qwen-free', 'mystery/model'], null]);
    const searched = modelMenu(input({ lists, query: 'gpt', zdrOnly: true }));
    expect([searched.groups, searched.noMatch]).toEqual([[], true]);
    expect(modelMenu(input({ connections: [CONNECTIONS[0] as ConnectionRow], zdrOnly: true })).groups.map((g) => g.account.id)).toEqual([CODEX]);
    const twins = [conn({ id: CODEX, provider: 'openrouter', label: 'OpenRouter', account: 'less@example.com', zdr: true }), conn({ id: ROUTER, provider: 'openrouter', label: 'OpenRouter', account: 'team@example.com' })];
    expect(modelMenu(input({ connections: twins, zdrOnly: true })).groups.map((g) => g.account.detail)).toEqual(['less@example.com']);
    const flagged = [conn({ id: CODEX, provider: 'anthropic', label: 'Claude', zdr: true }), ...CONNECTIONS.slice(1, 2)];
    expect(modelMenu(input({ connections: flagged, zdrOnly: true })).groups.map((g) => g.account.id)).toEqual([ROUTER]);
  });

  test('the cursor opens on the chosen row, and on the first result while searching', () => {
    expect(modelMenu(input({ lists })).start).toBe(0);
    expect(modelMenu(input({ lists, pick: PICK })).start).toBe(1);
    expect(modelMenu(input({ lists, pick: { connection: ROUTER, model: 'mystery/model' } })).start).toBe(4);
    expect(modelMenu(input({ lists, pick: { connection: GONE, model: 'claude' } })).start).toBeNull();
    expect(modelMenu(input({ lists, query: 'opus' })).start).toBe(0);
    expect(modelMenu(input({ lists, query: 'nothing like this' })).start).toBeNull();
    expect(modelMenu(input({})).start).toBeNull();
  });

  test('Up and Down move over the model rows, Enter picks the row under the cursor or only closes, and Escape closes the effort levels first', () => {
    const menu = modelMenu(input({ lists, pick: PICK }));
    const keys = (extra: Partial<KeyState>): KeyState => ({ menu, at: 1, effort: null, main: 'low', fixed: false, levels: 'none', ...extra });
    expect(choiceStep(keys({}), 'ArrowDown')).toEqual({ kind: 'move', at: 2 });
    expect(choiceStep(keys({ at: 4 }), 'ArrowDown')).toEqual({ kind: 'move', at: 4 });
    expect(choiceStep(keys({ at: 0 }), 'ArrowUp')).toEqual({ kind: 'move', at: 0 });
    expect(choiceStep(keys({ at: null }), 'ArrowDown')).toEqual({ kind: 'move', at: 0 });
    expect(choiceStep(keys({ at: null }), 'ArrowUp')).toEqual({ kind: 'move', at: 0 });
    expect(choiceStep(keys({ levels: 'flyout' }), 'ArrowDown')).toEqual({ kind: 'move', at: 2 });
    expect(choiceStep(keys({ levels: 'page' }), 'ArrowDown')).toBeNull();
    expect(choiceStep(keys({ menu: modelMenu(input({ pick: PICK })), at: null }), 'ArrowDown')).toBeNull();
    expect(choiceStep(keys({ menu: null, at: null }), 'ArrowDown')).toBeNull();
    expect(choiceStep(keys({}), 'Enter')).toEqual({ kind: 'pick', row: menu.rows[1] });
    expect(choiceStep(keys({ at: null }), 'Enter')).toEqual({ kind: 'close' });
    expect(choiceStep(keys({ menu: null, at: null }), 'Enter')).toEqual({ kind: 'close' });
    expect(choiceStep(keys({ levels: 'page' }), 'Enter')).toEqual({ kind: 'close' });
    expect(choiceStep(keys({}), 'Escape')).toEqual({ kind: 'close' });
    expect(choiceStep(keys({ levels: 'flyout' }), 'Escape')).toEqual({ kind: 'back' });
    expect(choiceStep(keys({ levels: 'page' }), 'Escape')).toEqual({ kind: 'back' });
    expect(choiceStep(keys({}), 'a')).toBeNull();
    expect(choiceStep(keys({}), 'Home')).toBeNull();
    expect(choiceStep(keys({}), 'PageDown')).toBeNull();
  });

  test('Left and Right step the effort one level in the order of the levels, with Default first only when it is a row of its own', () => {
    const menu = modelMenu(input({ lists }));
    const step = (key: string, extra: Partial<KeyState>) => choiceStep({ menu, at: 0, effort: null, main: 'low', fixed: false, levels: 'none', ...extra }, key);
    expect(step('ArrowRight', {})).toEqual({ kind: 'effort', effort: 'medium' });
    expect(step('ArrowLeft', {})).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowLeft', { effort: 'medium' })).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowLeft', { effort: 'low' })).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowRight', { effort: 'max' })).toEqual({ kind: 'effort', effort: 'max' });
    expect(step('ArrowRight', { main: 'asked' })).toEqual({ kind: 'effort', effort: 'low' });
    expect(step('ArrowLeft', { main: 'asked', effort: 'low' })).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowLeft', { main: null })).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowRight', { main: 'high', effort: 'medium' })).toEqual({ kind: 'effort', effort: null });
    expect(step('ArrowRight', { menu: null, at: null, levels: 'page' })).toEqual({ kind: 'effort', effort: 'medium' });
    expect([step('ArrowRight', { fixed: true }), step('ArrowLeft', { fixed: true, effort: 'high' })]).toEqual([null, null]);
  });

  test('the cursor stays on the same model when a list above it arrives, and falls back to where the menu opens when that model is gone', () => {
    const qwen = { account: ROUTER, id: 'qwen/qwen-free' };
    const half = modelMenu(input({ lists: new Map([[CODEX, loading], [ROUTER, routerList]]) }));
    const full = modelMenu(input({ lists }));
    expect([cursorAt(half, qwen), cursorAt(full, qwen)]).toEqual([1, 3]);
    expect(full.rows[3]?.id).toBe('qwen/qwen-free');
    expect([cursorAt(full, null), cursorAt(full, { account: ROUTER, id: 'gone/model' }), cursorAt(null, qwen)]).toEqual([0, 0, null]);
    expect(cursorAt(modelMenu(input({ pick: PICK })), qwen)).toBeNull();
  });
});

describe('the choice rules', () => {
  test('the button works whatever the box does: only a box known to be older limits it', () => {
    expect(choiceMode(undefined)).toBe('full');
    expect(choiceMode(status({ state: 'offline', version: null }))).toBe('full');
    expect(choiceMode(status({ version: '0.1.0-beta.343' }))).toBe('name');
    expect(choiceMode(status({ version: '0.1.0-beta.344' }))).toBe('effort');
    expect(choiceMode(status({ version: '0.1.0-beta.352' }))).toBe('effort');
    expect(choiceMode(status({ version: '0.1.0-beta.353' }))).toBe('full');
    expect(choiceMode(status({ version: null }))).toBe('full');
  });

  test('a model is the same only on the same account and model id', () => {
    expect(sameModel(null, null)).toBe(true);
    expect(sameModel(PICK, null)).toBe(false);
    expect(sameModel(null, PICK)).toBe(false);
    expect(sameModel(PICK, { ...PICK })).toBe(true);
    expect(sameModel(PICK, { connection: ROUTER, model: 'gpt-6.3' })).toBe(false);
    expect(sameModel(PICK, { connection: CODEX, model: 'gpt-6.2-astra' })).toBe(false);
  });

  test('the button reads the model, its zero data retention with its caveat, and the effort, or only the effort without a model, and the read-only name the same way', () => {
    expect(choiceLabel({ kind: 'shown', label: 'GPT-6.3', zdr: false }, 'High')).toBe('Model and effort: GPT-6.3, High');
    expect(choiceLabel({ kind: 'shown', label: 'GPT-6.3', zdr: false }, 'High', 'It does not cover the workers.')).toBe('Model and effort: GPT-6.3, High');
    expect(choiceLabel({ kind: 'shown', label: 'Claude Opus 5', zdr: true }, 'Low (default)')).toBe('Model and effort: Claude Opus 5, zero data retention, Low (default)');
    expect(choiceLabel({ kind: 'shown', label: 'Claude Opus 5', zdr: true }, 'Low (default)', 'It does not cover the workers.')).toBe('Model and effort: Claude Opus 5, zero data retention, Low (default). It does not cover the workers.');
    expect(choiceLabel({ kind: 'none' }, 'Default')).toBe('Effort: Default');
    expect(choiceLabel({ kind: 'shown', label: 'Claude Opus 5', zdr: true }, null, 'It does not cover the workers.')).toBe('Model: Claude Opus 5, zero data retention. It does not cover the workers.');
    expect(choiceLabel({ kind: 'shown', label: 'GPT-6.3', zdr: false }, null)).toBe('Model: GPT-6.3');
  });

  test('the key listener leaves modified keys, composing and what a button or switch presses itself alone, and turns Space on a switch into a toggle', () => {
    const press = (key: string, extra: Record<string, unknown> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, keyCode: 0, target: null, ...extra });
    const on = (role: string | null) => ({ getAttribute: (name: string) => (name === 'role' ? role : null) });
    expect(menuKey(press('ArrowDown'))).toBe('ArrowDown');
    expect(menuKey(press('ArrowDown', { shiftKey: true }))).toBeNull();
    expect(menuKey(press('k', { metaKey: true }))).toBeNull();
    expect(menuKey(press('Enter', { ctrlKey: true }))).toBeNull();
    expect(menuKey(press('ArrowLeft', { altKey: true }))).toBeNull();
    expect(menuKey(press('Enter', { isComposing: true }))).toBeNull();
    expect(menuKey(press('Enter', { keyCode: 229 }))).toBeNull();
    expect(menuKey(press('Enter', { target: on('button') }))).toBeNull();
    expect(menuKey(press(' ', { target: on('button') }))).toBeNull();
    expect(menuKey(press('Enter', { target: on('switch') }))).toBeNull();
    expect(menuKey(press(' ', { target: on('switch') }))).toBe(TOGGLE);
    expect(menuKey(press(' ', { target: on(null) }))).toBe(' ');
    expect(menuKey(press('ArrowRight', { target: on('button') }))).toBe('ArrowRight');
    expect(menuKey(press('Enter', { target: on(null) }))).toBe('Enter');
    expect(menuKey(press('Enter', { target: on('tab') }))).toBe('Enter');
    expect(menuKey(press('Escape', { target: on('switch') }))).toBe('Escape');
  });

  test('the key listener leaves a key alone while it belongs to another dialog above this one', () => {
    const press = (target: unknown) => ({ key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, target });
    const ours = { name: 'model and effort' };
    const jump = { name: 'jump' };
    const inside = (dialog: unknown) => ({ getAttribute: () => null, closest: () => dialog });
    expect(menuKey(press(inside(jump)), inside(ours))).toBeNull();
    expect(menuKey(press(inside(ours)), inside(ours))).toBe('Enter');
    expect(menuKey(press(inside(null)), inside(ours))).toBe('Enter');
    expect(menuKey(press(inside(jump)))).toBe('Enter');
  });
});
