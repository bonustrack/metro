import { describe, expect, test } from 'bun:test';
import type { ChatTitle } from '@metro-labs/client/api/chat-titles';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Server } from '@metro-labs/client/api/servers';
import { chatsOf, matchingChats } from '../src/components/jump/jump-entries.ts';
import { withOlderChats } from '../src/lib/chat-queries.ts';
import { groupJump, isJumpKey, jumpScore, markMatches, moveCursor, rankJump, tokensOf, type JumpEntry } from '../src/lib/jump.ts';
import { dialogOpen, listStep, plainKey } from '../src/lib/list-keys.ts';

const entry = (key: string, group: JumpEntry<null>['group'], crumbs: string[], extra: Partial<JumpEntry<null>> = {}): JumpEntry<null> => ({ key, group, crumbs, payload: null, ...extra });

const ENTRIES: JumpEntry<null>[] = [
  entry('agent:emma', 'agents', ['Emma'], { idle: true }),
  entry('agent:emmanuel', 'agents', ['Emmanuel'], { idle: true }),
  entry('agent:tony', 'agents', ['Tony'], { idle: true }),
  entry('section:models', 'pages', ['Models'], { idle: true }),
  entry('page:emma:home', 'pages', ['Emma', 'Home']),
  entry('page:emma:chats', 'pages', ['Emma', 'Channels']),
  entry('page:emma:chats:sessions', 'pages', ['Emma', 'Channels', 'Conversations']),
  entry('page:emma:settings', 'pages', ['Emma', 'Settings']),
  entry('page:emma:settings:model', 'pages', ['Emma', 'Settings', 'Model']),
  entry('page:tony:settings:model', 'pages', ['Tony', 'Settings', 'Model']),
  entry('restart:emma', 'actions', ['Restart Emma'], { words: ['reboot'] }),
  entry('terminal:emma', 'actions', ["Open Emma's terminal"], { words: ['shell'] }),
  entry('restart:tony', 'actions', ['Restart Tony'], { words: ['reboot'] }),
];

const keys = (query: string): string[] => rankJump(ENTRIES, query).map((e) => e.key);

describe('Jump search', () => {
  test('an empty search shows only what is marked idle, agents first', () => {
    expect(keys('')).toEqual(['agent:emma', 'agent:emmanuel', 'agent:tony', 'section:models']);
  });

  test('every word must match, and an exact word ranks above a prefix', () => {
    expect(keys('emma')).toEqual([
      'agent:emma', 'agent:emmanuel',
      'page:emma:home', 'page:emma:chats', 'page:emma:settings', 'page:emma:chats:sessions', 'page:emma:settings:model',
      'restart:emma', 'terminal:emma',
    ]);
    expect(keys('emma model')).toEqual(['page:emma:settings:model']);
    expect(keys('tony restart')).toEqual(['restart:tony']);
  });

  test('a prefix beats a word that only contains the letters, and the first crumb counts more', () => {
    const models = keys('model');
    expect(models[0]).toBe('section:models');
    expect(models.indexOf('page:emma:settings:model')).toBeLessThan(models.indexOf('page:tony:settings:model'));
    expect(jumpScore(entry('a', 'pages', ['Emma', 'Channels']), ['channel'])).toBeLessThan(jumpScore(entry('b', 'pages', ['Channels']), ['channel']) ?? 0);
    expect(jumpScore(entry('c', 'pages', ['Emma']), ['xyz'])).toBeNull();
  });

  test('extra words find an action by another name', () => {
    expect(keys('reboot')).toEqual(['restart:emma', 'restart:tony']);
    expect(keys('shell')).toEqual(['terminal:emma']);
  });

  test('results come grouped and capped per group', () => {
    const many = Array.from({ length: 12 }, (_, i) => entry(`page:${String(i)}`, 'pages', ['Page', String(i)]));
    expect(rankJump(many, 'page')).toHaveLength(6);
    expect(groupJump(rankJump(ENTRIES, 'emma')).map((g) => g.group)).toEqual(['agents', 'pages', 'actions']);
  });

  test('tokens ignore case and punctuation', () => {
    expect(tokensOf("  Emma's   TERMINAL ")).toEqual(['emma', 's', 'terminal']);
    expect(tokensOf('beta.312')).toEqual(['beta.312']);
  });

  test('the cursor wraps, and Cmd or Ctrl K opens Jump', () => {
    expect(moveCursor(0, -1, 4)).toBe(3);
    expect(moveCursor(3, 1, 4)).toBe(0);
    expect(moveCursor(2, 1, 0)).toBe(0);
    expect(isJumpKey('k', true, false)).toBe(true);
    expect(isJumpKey('K', false, true)).toBe(true);
    expect(isJumpKey('k', false, false)).toBe(false);
  });
});

describe('chats in Jump', () => {
  const EMMA: Server = { kind: 'box', id: 'emma1', host: 'emma.metro.box', machine: false, addedAt: 'now', avatar: null, slug: 'emma', name: 'Emma' };
  const chat = (id: string, title: string, updatedAt: number, extra: Partial<ChatTitle> = {}): ChatTitle => ({ id, agent: 'emma1', title, updatedAt, project: null, ...extra });
  const found = (chats: ChatTitle[], query: string): string[] => rankJump(chatsOf(chats, [EMMA]), query).map((e) => e.key);

  test('a chat is found by title, by agent and by project, and opens', () => {
    const chats = [chat('one', 'Plan the offsite', 1, { project: 'Travel' }), chat('two', 'Fix the login', 2, { agent: 'gone' })];
    expect(found(chats, 'offs')).toEqual(['chat:one']);
    expect(found(chats, 'emma')).toEqual(['chat:one']);
    expect(found(chats, 'travel plan')).toEqual(['chat:one']);
    expect(found(chats, 'login')).toEqual(['chat:two']);
    expect(found(chats, 'zurich')).toEqual([]);
    expect(chatsOf(chats, [EMMA])[1]?.payload).toMatchObject({ server: EMMA, sub: 'Travel', at: 1, action: { kind: 'go', target: { kind: 'chat', id: 'one' } } });
    expect(chatsOf([chat('blank', '', 1)], [EMMA])[0]?.crumbs).toEqual(['Chat']);
  });

  test('a title match ranks above an agent or project match, then the newest comes first, six at most', () => {
    const chats = [chat('agent', 'Fix the login', 9), chat('project', 'Fix the logout', 8, { project: 'Emma' }), chat('old', 'Ask Emma', 1), chat('new', 'Tell Emma', 2), chat('inside', 'The dilemma', 3)];
    expect(found(chats, 'emma')).toEqual(['chat:new', 'chat:old', 'chat:inside', 'chat:agent', 'chat:project']);
    expect(found(Array.from({ length: 9 }, (_, i) => chat(String(i), 'Plan', i)), 'plan')).toEqual(['8', '7', '6', '5', '4', '3'].map((id) => `chat:${id}`));
  });

  test('chats come after agents and before pages, and only once something is typed', () => {
    const entries = [...ENTRIES.map((e) => ({ ...e, payload: chatsOf([chat('x', '', 1)], [])[0]?.payload })), ...chatsOf([chat('one', 'Ask Emma', 1)], [EMMA])];
    expect(groupJump(rankJump(entries, 'emma')).map((g) => g.group)).toEqual(['agents', 'chats', 'pages', 'actions']);
    expect(groupJump(rankJump(entries, '')).map((g) => g.group)).toEqual(['agents', 'pages']);
  });

  test('the search of the phone chat list matches as Jump does, and keeps the order of the list', () => {
    const listed = (id: string, title: string, extra: Partial<Chat> = {}): Chat => ({ id, agent: 'emma1', title, updatedAt: 1, tags: { project: null, status: null, priority: null, labels: [] }, ...extra }) as unknown as Chat;
    const chats = [listed('one', 'Plan the offsite', { tags: { project: 'Travel', status: null, priority: null, labels: [] } }), listed('two', 'Fix the login', { agent: 'gone', updatedAt: 9 }), listed('three', 'Ask Emma')];
    const ids = (query: string): string[] => matchingChats(chats, [EMMA], query).map((one) => one.id);
    expect(ids('')).toEqual(['one', 'two', 'three']);
    expect(ids('emma')).toEqual(['one', 'three']);
    expect(ids('travel PLAN')).toEqual(['one']);
    expect(ids('login')).toEqual(['two']);
    expect(ids('zurich')).toEqual([]);
  });

  test('older chats are added to the list of the sidebar once, and the list wins', () => {
    const listed = { id: 'one', agent: 'emma1', title: 'New name', updatedAt: 5, tags: { project: 'Travel', status: null, priority: null, labels: [] } } as unknown as Chat;
    expect(withOlderChats([listed], [chat('one', 'Old name', 4), chat('two', 'Older', 1)])).toEqual([chat('one', 'New name', 5, { project: 'Travel' }), chat('two', 'Older', 1)]);
  });
});

describe('the marked text of a result', () => {
  const marked = (text: string, query: string): string => markMatches(text, query).map((part) => (part.match ? `[${part.text}]` : part.text)).join('');

  test('every word of the search is marked in any case and order, and the text stays whole', () => {
    expect(marked('Agent keys for the agent', 'AGENT')).toBe('[Agent] keys for the [agent]');
    expect(marked('Travel plan', 'plan tra')).toBe('[Tra]vel [plan]');
    expect(marked('Été à Zürich', 'zür é')).toBe('[É]t[é] à [Zür]ich');
    expect(marked('v1.2 and v1x2', '1.2')).toBe('v[1.2] and v1x2');
  });

  test('nothing is marked without a match or a search', () => {
    expect(markMatches('Agents', '')).toEqual([{ text: 'Agents', match: false }]);
    expect(markMatches('Agents', 'zzz')).toEqual([{ text: 'Agents', match: false }]);
  });
});

describe('J and K in a list', () => {
  test('J and K move from the open row and stop at the ends, Enter opens, Escape clears', () => {
    expect(listStep(null, 'j', 3, 0)).toEqual({ cursor: 1, open: null });
    expect(listStep(null, 'k', 3, 0)).toEqual({ cursor: 0, open: null });
    expect(listStep(null, 'j', 3, -1)).toEqual({ cursor: 0, open: null });
    expect(listStep(2, 'j', 3, 0)).toEqual({ cursor: 2, open: null });
    expect(listStep(1, 'Enter', 3, 0)).toEqual({ cursor: 1, open: 1 });
    expect(listStep(null, 'Enter', 3, 0)).toBeNull();
    expect(listStep(1, 'Escape', 3, 0)).toEqual({ cursor: null, open: null });
    expect(listStep(null, 'j', 0, 0)).toBeNull();
    expect(listStep(0, 'x', 3, 0)).toBeNull();
  });

  test('a key with Shift, Meta, Control or Alt is not a list key', () => {
    const press = { key: 'j', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };
    expect(plainKey(press)).toBe('j');
    expect(plainKey({ ...press, key: 'J', shiftKey: true })).toBeNull();
    expect(plainKey({ ...press, metaKey: true })).toBeNull();
    expect(plainKey({ ...press, key: 'Enter', ctrlKey: true })).toBeNull();
    expect(plainKey({ ...press, altKey: true })).toBeNull();
  });

  test('an open dialog or modal takes the keys away from the list', () => {
    const page = (open: boolean): { querySelector: (selector: string) => unknown } => ({ querySelector: (selector) => (open && selector === '[aria-modal="true"]' ? {} : null) });
    expect(dialogOpen(page(true))).toBe(true);
    expect(dialogOpen(page(false))).toBe(false);
    expect(dialogOpen(undefined)).toBe(false);
  });
});
