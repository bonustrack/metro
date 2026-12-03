import { beforeEach, describe, expect, test } from 'bun:test';
import type { TurnChoice, TurnView } from '@metro-labs/client/api/chat-turns';
import { toConnection, type ConnectionRow } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { configurePlatform, memoryKeyValue, writeItem } from '@metro-labs/client/platform';
import { chatChoiceOf, keepModel, modelAllowed, modelFor, modelOf } from '../src/lib/chat-choice.ts';
import { keepEffort } from '../src/lib/chat-effort.ts';
import { pickedModelView } from '../src/lib/chat-model.ts';
import { defaultItem, modelMenu, SEARCH_FROM, type MenuInput } from '../src/lib/chat-model-menu.ts';
import { rememberSend } from '../src/lib/chat-sends.ts';
import { TurnWatch, type TurnApi } from '../src/lib/chat-turn.ts';
import type { ListRead } from '../src/lib/model-queries.ts';

const CODEX = 'connCodex01';
const ROUTER = 'connRouter1';
const GONE = 'connGone001';
const PICK = { connection: CODEX, model: 'gpt-6.3' };

const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.354', owner: null, ...extra });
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

const input = (extra: Partial<MenuInput>): MenuInput => ({ connections: CONNECTIONS, orgFailed: false, lists: new Map(), pick: null, query: '', ...extra });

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

  test('can be picked only on a live box from beta.354, and an unknown version never hides it', () => {
    expect(modelAllowed(undefined)).toBe(false);
    expect(modelAllowed(status({}))).toBe(true);
    expect(modelAllowed(status({ version: null }))).toBe(true);
    expect(modelAllowed(status({ version: '0.1.0-beta.353' }))).toBe(false);
    expect(modelAllowed(status({ state: 'offline' }))).toBe(false);
    expect(modelFor(status({ version: '0.1.0-beta.353' }), PICK)).toBeNull();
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

  test('reads with its own account and name once both are known, and steps aside when its account is gone or signed out', () => {
    const read = { pick: PICK, connections: CONNECTIONS, orgFailed: false, options: [option('gpt-6.3', 'GPT-6.3')], optionsSettled: true };
    expect(pickedModelView(read)).toEqual({ kind: 'shown', label: 'GPT-6.3', provider: 'codex' });
    expect(pickedModelView({ ...read, connections: undefined })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined, optionsSettled: false })).toEqual({ kind: 'pending' });
    expect(pickedModelView({ ...read, options: undefined })).toEqual({ kind: 'shown', label: 'gpt-6.3', provider: 'codex' });
    expect(pickedModelView({ ...read, pick: { connection: 'connNowhere', model: 'x' } })).toEqual({ kind: 'gone' });
    expect(pickedModelView({ ...read, pick: { connection: GONE, model: 'claude' } })).toEqual({ kind: 'resting' });
    expect(pickedModelView({ ...read, connections: undefined, orgFailed: true })).toEqual({ kind: 'shown', label: 'GPT-6.3', provider: null });
  });
});

describe('the model menu', () => {
  test('starts with the Default entry named after the route, then each connected account with its own models, the pick checked', () => {
    expect(defaultItem('GPT-6.2-Astra')).toBe('Default: GPT-6.2-Astra');
    expect(defaultItem(null)).toBe('Default');
    const lists = new Map([[CODEX, ready([option('gpt-6.2-astra', 'GPT-6.2-Astra'), option('gpt-6.3', 'GPT-6.3')])], [ROUTER, ready([option('anthropic/claude-opus-5', 'Anthropic: Claude Opus 5', true), option('meta/llama', 'Meta: Llama', false)])]]);
    expect(modelMenu(input({ lists, pick: PICK }))).toEqual({
      state: 'ready',
      searchable: false,
      noMatch: false,
      groups: [
        { id: CODEX, provider: 'codex', label: 'ChatGPT Pro', kind: 'models', rows: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', selected: false }, { id: 'gpt-6.3', name: 'GPT-6.3', selected: true }] },
        { id: ROUTER, provider: 'openrouter', label: 'OpenRouter', kind: 'models', rows: [{ id: 'anthropic/claude-opus-5', name: 'Claude Opus 5', selected: false }] },
      ],
    });
  });

  test('never shows an empty menu: placeholders while a list loads, a line when it fails, and the organization read too', () => {
    expect(modelMenu(input({ connections: undefined }))).toEqual({ state: 'loading' });
    expect(modelMenu(input({ connections: undefined, orgFailed: true }))).toEqual({ state: 'failed' });
    const menu = modelMenu(input({ lists: new Map([[ROUTER, { data: undefined, failed: true }]]) }));
    expect(menu.state === 'ready' ? menu.groups.map((g) => [g.id, g.kind]) : null).toEqual([[CODEX, 'loading'], [ROUTER, 'failed']]);
    expect(modelMenu(input({ connections: [CONNECTIONS[2] as ConnectionRow] }))).toEqual({ state: 'ready', groups: [], searchable: false, noMatch: false });
  });

  test('offers a search past a dozen models, which keeps only the accounts with a match and says when nothing matches', () => {
    const many = Array.from({ length: SEARCH_FROM }, (_, at) => option(`gpt-${String(at)}`));
    const lists = new Map([[CODEX, ready([...many, option('gpt-6.3', 'GPT-6.3')])], [ROUTER, ready([option('anthropic/claude-opus-5', 'Anthropic: Claude Opus 5', true)])]]);
    const searched = modelMenu(input({ lists, query: 'opus' }));
    expect(searched.state === 'ready' ? [searched.searchable, searched.groups.map((g) => g.id)] : null).toEqual([true, [ROUTER]]);
    expect(modelMenu(input({ lists, query: 'nothing like this' }))).toMatchObject({ state: 'ready', noMatch: true, groups: [] });
  });
});
