import { beforeEach, describe, expect, test } from 'bun:test';
import type { SentModel } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { toModelSettings, type ModelSettings } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { configurePlatform, memoryKeyValue, readItem, writeItem } from '@metro-labs/client/platform';
import { chatChoiceOf, keepModel, keptModelOf, modelOf, noteShownModel } from '../src/lib/chat-choice.ts';
import { composerPick, latestSent, moveLine, pickProvider, runtimeOf, sentPick, sentProvider, switchWords, type SentPick } from '../src/lib/chat-last-model.ts';
import type { ListRead } from '../src/lib/model-lists.ts';

const CLAUDE = 'connClaude1';
const CODEX = 'connCodex01';
const CODEX_TWO = 'connCodex02';
const GEMINI = 'connGemini1';
const RESTING = 'connResting';
const OPUS: SentModel = { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', provider: 'anthropic', connection: CLAUDE };
const ASTRA: SentModel = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex', connection: CODEX };
const ASTRA_PICK = { connection: CODEX, model: 'gpt-6.3-astra' };

const settingsOf = (runner: boolean | null): ModelSettings =>
  toModelSettings({
    route: CLAUDE,
    model: 'claude-opus-5-6',
    runner,
    connections: [
      { id: CLAUDE, provider: 'anthropic', label: 'Claude' },
      { id: CODEX, provider: 'codex', label: 'ChatGPT' },
      { id: CODEX_TWO, provider: 'codex', label: 'ChatGPT team' },
      { id: GEMINI, provider: 'gemini', label: 'Gemini' },
      { id: RESTING, provider: 'openrouter', label: 'OpenRouter', signedOut: true },
    ],
  });

const SETTINGS = settingsOf(true);
const option = (id: string): ModelOption => ({ id, name: id, price: '', zdr: null });
const ready = (...ids: string[]): ListRead => ({ data: ids.map(option), failed: false, retry: () => undefined });
const loading: ListRead = { data: undefined, failed: false, retry: () => undefined };
const failed: ListRead = { data: undefined, failed: true, retry: () => undefined };
const listsOf = (entries: [string, ListRead][]): ReadonlyMap<string, ListRead> => new Map(entries);
const facts = (lists: ReadonlyMap<string, ListRead>, settings: ModelSettings = SETTINGS) => ({ settings, failed: false, lists });

let made = 0;
function message(model: SentModel | null, extra: Partial<ChatMessage> = {}): ChatMessage {
  made += 1;
  return { id: `msg${String(made)}`, seq: made, role: 'user', author: 'user1', replyTo: null, answeredBy: null, at: made, text: 'hi', files: [], model, reply: null, event: null, ...extra };
}

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

describe('the model a chat last used', () => {
  test('is the model of the latest message a person sent with one, never an aside, a reply or an event, and counts those messages', () => {
    const messages = [message(OPUS), message(null, { role: 'assistant' }), message(ASTRA), message({ ...OPUS, id: 'aside-model' }, { aside: true }), message(null), message(null, { role: 'event' })];
    expect(latestSent(messages)).toEqual({ model: ASTRA, count: 2 });
    expect(latestSent([message(null), message(null, { role: 'assistant' })])).toBeNull();
    expect(latestSent([])).toBeNull();
  });

  test('is shown when it is newer than this device pick, and a pick made after it wins until the next message with a model', () => {
    const latest = { model: ASTRA, count: 2 };
    const astra: SentPick = { kind: 'pick', pick: ASTRA_PICK };
    expect(composerPick(null, latest, astra)).toEqual({ kind: 'ready', pick: ASTRA_PICK });
    expect(composerPick({ pick: null, seen: 1 }, latest, astra)).toEqual({ kind: 'ready', pick: ASTRA_PICK });
    expect(composerPick({ pick: null, seen: 2 }, latest, astra)).toEqual({ kind: 'ready', pick: null });
    expect(composerPick({ pick: { connection: CODEX_TWO, model: 'gpt-6.2' }, seen: 2 }, latest, { kind: 'pending' })).toEqual({ kind: 'ready', pick: { connection: CODEX_TWO, model: 'gpt-6.2' } });
  });

  test('waits while the message model is being resolved, and falls back to what the composer showed before when it cannot be', () => {
    const latest = { model: ASTRA, count: 1 };
    expect(composerPick(null, latest, { kind: 'pending' })).toEqual({ kind: 'pending' });
    expect(composerPick({ pick: null, seen: 0 }, latest, { kind: 'pending' })).toEqual({ kind: 'pending' });
    expect(composerPick(null, latest, { kind: 'none' })).toEqual({ kind: 'ready', pick: null });
    expect(composerPick({ pick: ASTRA_PICK, seen: 0 }, latest, { kind: 'none' })).toEqual({ kind: 'ready', pick: ASTRA_PICK });
  });

  test('a new chat with no message keeps the pick of this device, or Default', () => {
    expect(composerPick(null, null, null)).toEqual({ kind: 'ready', pick: null });
    expect(composerPick({ pick: ASTRA_PICK, seen: 0 }, null, null)).toEqual({ kind: 'ready', pick: ASTRA_PICK });
  });
});

describe('a message model is turned back into a pick', () => {
  test('the route model of the route account is Default, with or without an account on the message', () => {
    expect(sentPick(OPUS, facts(listsOf([])))).toEqual({ kind: 'pick', pick: null });
    expect(sentPick({ id: 'claude-opus-5-6', name: 'Claude Opus 5.6' }, facts(listsOf([])))).toEqual({ kind: 'pick', pick: null });
    expect(sentPick({ id: 'claude-opus-5-6', name: 'Opus', provider: 'openrouter' }, facts(listsOf([])))).toEqual({ kind: 'none' });
  });

  test('a message with its account is that account, once its list names the model; a failed list is trusted, a gone or signed-out account is not', () => {
    expect(sentPick(ASTRA, facts(listsOf([[CODEX, ready('gpt-6.3-astra')]])))).toEqual({ kind: 'pick', pick: ASTRA_PICK });
    expect(sentPick(ASTRA, facts(listsOf([[CODEX, loading]])))).toEqual({ kind: 'pending' });
    expect(sentPick(ASTRA, facts(listsOf([])))).toEqual({ kind: 'pending' });
    expect(sentPick(ASTRA, facts(listsOf([[CODEX, ready('gpt-6.2')]])))).toEqual({ kind: 'none' });
    expect(sentPick(ASTRA, facts(listsOf([[CODEX, failed]])))).toEqual({ kind: 'pick', pick: ASTRA_PICK });
    expect(sentPick({ ...ASTRA, connection: 'connDeleted' }, facts(listsOf([])))).toEqual({ kind: 'none' });
    expect(sentPick({ id: 'free/model', name: 'Free', connection: RESTING }, facts(listsOf([[RESTING, ready('free/model')]])))).toEqual({ kind: 'none' });
  });

  test('a message without its account takes the first account of its provider that lists the model, in the route order', () => {
    const old = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex' };
    expect(sentPick(old, facts(listsOf([[CODEX, ready('gpt-6.2')], [CODEX_TWO, ready('gpt-6.3-astra')]])))).toEqual({ kind: 'pick', pick: { connection: CODEX_TWO, model: 'gpt-6.3-astra' } });
    expect(sentPick(old, facts(listsOf([[CODEX, loading], [CODEX_TWO, ready('gpt-6.3-astra')]])))).toEqual({ kind: 'pending' });
    expect(sentPick(old, facts(listsOf([[CODEX, failed], [CODEX_TWO, ready('gpt-6.2')]])))).toEqual({ kind: 'none' });
    const unnamed = { id: 'gemini-4-neon', name: 'Gemini 4 Neon' };
    const others: [string, ListRead][] = [[CLAUDE, ready('claude-opus-5-6')], [CODEX, ready()], [CODEX_TWO, ready()]];
    expect(sentPick(unnamed, facts(listsOf([...others, [GEMINI, ready('gemini-4-neon')]])))).toEqual({ kind: 'pick', pick: { connection: GEMINI, model: 'gemini-4-neon' } });
    expect(sentPick(unnamed, facts(listsOf(others), settingsOf(false)))).toEqual({ kind: 'none' });
  });

  test('waits for the agent model setup, and gives up when it cannot be read', () => {
    const lists = listsOf([[CODEX, ready('gpt-6.3-astra')]]);
    expect(sentPick(ASTRA, { settings: undefined, failed: false, lists })).toEqual({ kind: 'pending' });
    expect(sentPick(ASTRA, { settings: undefined, failed: true, lists })).toEqual({ kind: 'none' });
  });
});

describe('where a chat runs', () => {
  test('a ChatGPT model runs in Codex and a Gemini model in Antigravity only when the agent has a runner; every other model in Claude Code', () => {
    expect(['anthropic', 'openrouter', 'bedrock', 'routeway'].map((provider) => runtimeOf(provider, true))).toEqual(['claude', 'claude', 'claude', 'claude']);
    expect(['anthropic', 'openrouter'].map((provider) => runtimeOf(provider, null))).toEqual(['claude', 'claude']);
    expect([runtimeOf('codex', true), runtimeOf('codex', false), runtimeOf('codex', null)]).toEqual(['codex', 'claude', null]);
    expect([runtimeOf('gemini', true), runtimeOf('gemini', false), runtimeOf('gemini', null)]).toEqual(['agy', 'claude', null]);
    expect(runtimeOf(undefined, true)).toBeNull();
  });

  test('the provider of a message is its account, else the provider it was sent with, else the account it resolved to', () => {
    expect(sentProvider(ASTRA, SETTINGS, null)).toBe('codex');
    expect(sentProvider({ ...ASTRA, connection: 'connDeleted' }, SETTINGS, null)).toBe('codex');
    expect(sentProvider({ id: 'gemini-4-neon', name: 'Neon' }, SETTINGS, { kind: 'pick', pick: { connection: GEMINI, model: 'gemini-4-neon' } })).toBe('gemini');
    expect(sentProvider({ id: 'x', name: 'X' }, SETTINGS, { kind: 'none' })).toBeUndefined();
    expect([pickProvider(null, SETTINGS), pickProvider(ASTRA_PICK, SETTINGS)]).toEqual(['anthropic', 'codex']);
  });

  test('says when a pick moves the agent to another program, and stays quiet when it does not or when it cannot know', () => {
    expect([switchWords('claude', 'codex'), switchWords('codex', 'claude'), switchWords('claude', 'agy'), switchWords('agy', 'codex')]).toEqual(['Switches to Codex', 'Switches to Claude Code', 'Switches to Antigravity', 'Switches to Codex']);
    expect([switchWords('claude', 'claude'), switchWords(null, 'codex'), switchWords('claude', null)]).toEqual([null, null, null]);
    expect(moveLine('Emma', 'claude', 'codex')).toBe("Your next message moves Emma from Claude Code to Codex. Emma keeps this chat's messages.");
    expect(moveLine('Tony', 'agy', 'claude')).toBe("Your next message moves Tony from Antigravity to Claude Code. Tony keeps this chat's messages.");
    expect([moveLine('Emma', 'codex', 'codex'), moveLine('Emma', null, 'codex'), moveLine('Emma', 'codex', null)]).toEqual([null, null, null]);
  });
});

describe('the pick kept on this device', () => {
  test('keeps how many messages with a model the chat had when it was made, and Default after a message is kept too', () => {
    keepModel('chatKept001', ASTRA_PICK, 3);
    expect(keptModelOf('chatKept001')).toEqual({ pick: ASTRA_PICK, seen: 3 });
    keepModel('chatKept001', null, 4);
    expect(keptModelOf('chatKept001')).toEqual({ pick: null, seen: 4 });
    expect(modelOf('chatKept001')).toBeNull();
    keepModel('chatKept001', null);
    expect([keptModelOf('chatKept001'), readItem('metro.chat.model:chatKept001')]).toEqual([null, null]);
  });

  test('a pick from before keeps working as one made before any message, and a broken mark is read as none', () => {
    writeItem('metro.chat.model:chatKept002', JSON.stringify(ASTRA_PICK));
    expect(keptModelOf('chatKept002')).toEqual({ pick: ASTRA_PICK, seen: 0 });
    writeItem('metro.chat.model:chatKept002', JSON.stringify({ ...ASTRA_PICK, seen: -1 }));
    expect(keptModelOf('chatKept002')).toEqual({ pick: ASTRA_PICK, seen: 0 });
    for (const bad of [{ seen: 'two' }, { seen: 1.5 }, {}]) {
      writeItem('metro.chat.model:chatKept002', JSON.stringify(bad));
      expect(keptModelOf('chatKept002')).toBeNull();
    }
  });

  test('a turn runs on the model the composer shows, Default included, and on the kept pick until the composer has shown one', () => {
    keepModel('chatKept003', ASTRA_PICK);
    expect(chatChoiceOf('chatKept003')).toEqual({ model: ASTRA_PICK });
    noteShownModel('chatKept003', null);
    expect(chatChoiceOf('chatKept003')).toEqual({});
    noteShownModel('chatKept003', { connection: CODEX_TWO, model: 'gpt-6.2' });
    expect(chatChoiceOf('chatKept003')).toEqual({ model: { connection: CODEX_TWO, model: 'gpt-6.2' } });
  });
});
