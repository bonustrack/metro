import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatEffort } from '@metro-labs/core/chat';
import { toModelSettings } from '@metro-labs/client/api/model';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { configurePlatform, memoryKeyValue, writeItem } from '@metro-labs/client/platform';
import { effortAllowed, effortFor, effortLabel, effortOf, effortRows, effortShort, effortStep, modelEffort, keepEffort, levelFixed, mainEffortOf, type EffortChoice } from '../src/lib/chat-effort.ts';
import { chatModelView } from '../src/lib/chat-model.ts';
import { rememberSend } from '../src/lib/chat-sends.ts';
import { TurnWatch } from '../src/lib/chat-turn.ts';
import { noteSpans, progressLine, subagentRow } from '../src/lib/chat-words.ts';
import { turnApi } from './chat-fixtures.ts';

const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.344', owner: null, ...extra });

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

describe('the effort picker', () => {
  test('stands aside only for a Gemini model whose id already names its level', () => {
    expect(['gemini-4-neon-high', 'gemini-4-neon-low', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-tiered-xhigh', 'gemini-helium-medium'].map((id) => levelFixed('gemini', id))).toEqual([true, true, true, true, true]);
    expect(['gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen-sonar', 'gemini-pro-orchestrator-neon', 'gemini-2.5-flash-thinking'].map((id) => levelFixed('gemini', id))).toEqual([false, false, false, false, false]);
    expect([levelFixed('openrouter', 'acme/model-high'), levelFixed('codex', 'gpt-6.3-astra'), levelFixed(undefined, 'gemini-4-neon-high'), levelFixed('gemini', null)]).toEqual([false, false, false, false]);
  });

  test('shows whatever the box does; only a box known to be older than beta.344 hides it', () => {
    expect(effortAllowed(undefined)).toBe(true);
    expect(effortAllowed(status({}))).toBe(true);
    expect(effortAllowed(status({ version: null }))).toBe(true);
    expect(effortAllowed(status({ version: '0.1.0-beta.343' }))).toBe(false);
    expect(effortAllowed(status({ state: 'offline', version: null }))).toBe(true);
    expect(effortFor(status({ version: '0.1.0-beta.343' }), 'max')).toBeNull();
    expect(effortFor(status({}), 'max')).toBe('max');
  });

  test('the choice is remembered per chat in this browser, and Default stores nothing', () => {
    expect(effortOf('chatAAAAAAA')).toBeNull();
    keepEffort('chatAAAAAAA', 'high');
    expect(effortOf('chatAAAAAAA')).toBe('high');
    expect(effortOf('chatBBBBBBB')).toBeNull();
    keepEffort('chatAAAAAAA', null);
    expect(effortOf('chatAAAAAAA')).toBeNull();
    writeItem('metro.chat.effort:chatCCCCCCC', 'ultra');
    expect(effortOf('chatCCCCCCC')).toBeNull();
  });

  test("reads in plain words, and the Effort row names the level the Gateway gives the main thread", () => {
    expect(effortShort(null, 'low')).toBe('Low');
    expect(effortShort(null, 'max')).toBe('Max');
    expect(effortShort(null, 'asked')).toBe('Default');
    expect(effortShort(null, null)).toBe('Default');
    expect(effortShort('high', 'low')).toBe('High');
    expect(effortShort('low', 'low')).toBe('Low');
    expect(effortLabel(null, 'low')).toBe('Low (default)');
    expect(effortLabel(null, 'asked')).toBe('As the agent asks (default)');
    expect(effortLabel(null, null)).toBe('Default');
    expect(effortLabel('high', 'low')).toBe('High');
  });

  test('Default names no level until the box answers one, so it is never wrong', () => {
    const answer = (effort?: unknown) => toModelSettings({ route: '', model: '', connections: [], ...(effort === undefined ? {} : { effort }) });
    expect(effortShort(null, mainEffortOf(undefined))).toBe('Default');
    expect(effortShort(null, mainEffortOf(answer()))).toBe('Default');
    expect(effortShort(null, mainEffortOf(answer({ helpers: 'max' })))).toBe('Default');
    expect(effortShort(null, mainEffortOf(answer({ main: 'ultra' })))).toBe('Default');
    expect(effortShort(null, mainEffortOf(answer({ main: 'medium', helpers: 'max' })))).toBe('Medium');
  });
});

describe('the effort levels', () => {
  const rows = (effort: EffortChoice, main: Parameters<typeof effortRows>[1]) => effortRows(effort, main).map((row) => [row.word, row.tag, row.checked, row.choice]);

  test('the Gateway level is tagged Default and saves Default, and the level in use is checked', () => {
    expect(rows(null, 'low')).toEqual([['Low', 'Default', true, null], ['Medium', null, false, 'medium'], ['High', null, false, 'high'], ['Max', null, false, 'max']]);
    expect(rows('high', 'low')).toEqual([['Low', 'Default', false, null], ['Medium', null, false, 'medium'], ['High', null, true, 'high'], ['Max', null, false, 'max']]);
    expect(rows('low', 'low')).toEqual([['Low', 'Default', true, null], ['Medium', null, false, 'medium'], ['High', null, false, 'high'], ['Max', null, false, 'max']]);
  });

  test('As the agent asks or an unknown level puts a Default row first and tags no level', () => {
    expect(rows(null, 'asked')).toEqual([['Default', 'As the agent asks', true, null], ['Low', null, false, 'low'], ['Medium', null, false, 'medium'], ['High', null, false, 'high'], ['Max', null, false, 'max']]);
    expect(rows('max', null)).toEqual([['Default', null, false, null], ['Low', null, false, 'low'], ['Medium', null, false, 'medium'], ['High', null, false, 'high'], ['Max', null, true, 'max']]);
  });

  test('Left and Right move one level in that order and stop at both ends', () => {
    expect(effortStep(effortRows(null, 'low'), 1)).toBe('medium');
    expect(effortStep(effortRows('medium', 'low'), -1)).toBeNull();
    expect(effortStep(effortRows(null, 'low'), -1)).toBeNull();
    expect(effortStep(effortRows('max', 'low'), 1)).toBe('max');
    expect(effortStep(effortRows('low', 'high'), 1)).toBe('medium');
    expect(effortStep(effortRows('medium', 'high'), 1)).toBeNull();
    expect(effortStep(effortRows(null, 'asked'), 1)).toBe('low');
    expect(effortStep(effortRows('low', null), -1)).toBeNull();
    expect(effortStep(effortRows(null, null), -1)).toBeNull();
  });

  test('persistent is exclusive to ChatGPT Astra and clears on other models', () => {
    const astra = modelEffort('codex', 'gpt-6.3-astra', 'persistent', 'low');
    expect(astra.levels.filter((row) => row.checked).map((row) => row.choice)).toEqual(['persistent']);
    expect(modelEffort('openrouter', 'gpt-6.3-astra', 'persistent', null).value).toBeNull();
    expect(modelEffort('codex', 'gpt-6.2-astra', 'persistent', null).value).toBeNull();
  });

  test('only offers levels the model can use, including the effective default', () => {
    expect(modelEffort('gemini', 'gemini-4-neon-high', 'low', 'low').levels).toEqual([]);
    const router = modelEffort('openrouter', 'acme/model', 'max', 'low');
    expect(router.levels.map((row) => row.word)).toEqual(['Low', 'Medium', 'High']);
    expect(router.value).toBe('high');
    expect(effortStep(router.levels, 1)).toBe('high');
    const main = modelEffort('openrouter', 'acme/model', null, 'max');
    expect(main.levels.filter((row) => row.checked)).toEqual([{ word: 'High', tag: 'Default', choice: null, checked: true }]);
    expect(modelEffort('codex', 'gpt-6.3', 'max', 'low').value).toBe('max');
  });

  test('the button names the level in one word, and As the agent asks reads Default there', () => {
    expect(effortShort(null, 'low')).toBe('Low');
    expect(effortShort(null, 'asked')).toBe('Default');
    expect(effortShort(null, null)).toBe('Default');
    expect(effortShort('high', 'low')).toBe('High');
  });
});

async function startWith(message: string, effort: EffortChoice): Promise<(ChatEffort | undefined)[]> {
  const sent: (ChatEffort | undefined)[] = [];
  const api = turnApi({ send: (_host, _ticket, _text, chosen) => { sent.push(chosen?.effort); return Promise.resolve({ turn: 't', queued: false }); } });
  rememberSend(message, 'send-ticket', 'hi');
  await new TurnWatch({ api, host: 'box.ts.net', chat: 'chatAAAAAAA', message, sentAt: Date.now(), ticket: () => 'view', choice: () => (effort === null ? {} : { effort }), onChange: () => undefined, onDone: () => undefined, onStopFailed: () => undefined, signal: new AbortController().signal }).run();
  return sent;
}

describe('every turn the page starts carries the chat effort', () => {
  test('a chosen effort reaches the turn start, and Default sends none', async () => {
    expect(await startWith('msgEffort01', 'max')).toEqual(['max']);
    expect(await startWith('msgEffort02', null)).toEqual([undefined]);
  });
});

describe('a subagent row', () => {
  const part = (extra: Record<string, unknown>) => ({ name: 'Agent', input: JSON.stringify({ description: 'Read the  contracts', prompt: 'long' }), result: null, ...extra });

  test('names the subagent by its description and shows its steps while it runs', () => {
    expect(subagentRow(part({ steps: 3, now: 'Reading lease.pdf' }), true)).toEqual({ title: 'Read the contracts', line: '3 steps · Reading lease.pdf', note: [] });
    expect(subagentRow(part({ name: 'Task', steps: 1 }), true)?.line).toBe('1 step');
    expect(subagentRow(part({}), true)?.line).toBe('Starting');
    expect(subagentRow(part({ input: '{}' }), true)?.title).toBe('Subagent');
  });

  test('reads like any tool row once it is done, and a plain tool is no subagent', () => {
    expect(subagentRow(part({ steps: 9, result: 'All read.' }), true)).toEqual({ title: 'Read the contracts', line: '', note: [] });
    expect(subagentRow(part({ steps: 9 }), false)?.line).toBe('');
    expect(subagentRow(part({ name: 'Bash' }), true)).toBeNull();
  });

  test('shows its latest note in words instead of its last tool while it runs, with a bold title kept bold', () => {
    const noted = part({ steps: 4, now: 'Bash ls', thought: '**Searching the logs**\n\nI will grep for `ERROR` first.' });
    expect(subagentRow(noted, true)).toEqual({ title: 'Read the contracts', line: '4 steps', note: [{ text: 'Searching the logs', bold: true }, { text: ' I will grep for ERROR first.', bold: false }] });
    expect(progressLine(noted)).toBe('4 steps · Searching the logs I will grep for ERROR first.');
    expect(subagentRow(part({ thought: 'Thinking it over' }), true)).toEqual({ title: 'Read the contracts', line: '', note: [{ text: 'Thinking it over', bold: false }] });
    expect(subagentRow(part({ steps: 2, now: 'Read a.md', thought: '  ' }), true)).toEqual({ title: 'Read the contracts', line: '2 steps · Read a.md', note: [] });
    expect(subagentRow({ ...noted, result: 'Done.' }, true)).toEqual({ title: 'Read the contracts', line: '', note: [] });
    expect(subagentRow(noted, false)?.note).toEqual([]);
  });

  test('a cut note never leaves a bold mark open, and a long note fits one line of words', () => {
    expect(noteSpans('**Cut in the mid…')).toEqual([{ text: 'Cut in the mid…', bold: false }]);
    expect(noteSpans('a **b** c **d')).toEqual([{ text: 'a ', bold: false }, { text: 'b', bold: true }, { text: ' c ', bold: false }, { text: 'd', bold: false }]);
    expect(noteSpans(undefined)).toEqual([]);
    expect(progressLine({ thought: 'x'.repeat(300) }).length).toBe(120);
  });

  test('a note of marks and spaces only is no note, so the row keeps its last tool, and a lone backtick leaves no extra space', () => {
    for (const thought of ['** **', '** `` **', '``', '****', ' ` \n '])
      expect([noteSpans(thought), subagentRow(part({ steps: 2, now: 'Read a.md', thought }), true)?.line, progressLine({ steps: 2, now: 'Read a.md', thought })]).toEqual([[], '2 steps · Read a.md', '2 steps · Read a.md']);
    expect(noteSpans(' ` Reading the ` file')).toEqual([{ text: 'Reading the file', bold: false }]);
    expect(noteSpans('**Bold** **More**')).toEqual([{ text: 'Bold', bold: true }, { text: ' ', bold: false }, { text: 'More', bold: true }]);
  });
});

describe('the model a chat runs as', () => {
  const settings = (route: string, model: string) => toModelSettings({ route, model, connections: [{ id: 'connAAAAAAA', provider: 'anthropic', label: 'Claude team' }] });

  test('waits for the box and the model list, then reads like the Gateway page', () => {
    const read = { settings: settings('connAAAAAAA', 'claude-sonnet-4-5'), failed: false, options: [{ id: 'claude-sonnet-4-5', name: 'Anthropic: Claude Sonnet 4.5', price: '', zdr: null }], optionsSettled: true };
    expect(chatModelView({ ...read, settings: undefined })).toEqual({ kind: 'pending' });
    expect(chatModelView({ ...read, options: undefined, optionsSettled: false })).toEqual({ kind: 'pending' });
    expect(chatModelView(read)).toEqual({ kind: 'shown', label: 'Claude Sonnet 4.5', zdr: false });
    expect(chatModelView({ ...read, options: undefined })).toEqual({ kind: 'shown', label: 'claude-sonnet-4-5', zdr: false });
  });

  test('shows nothing when the box does not answer or has no route', () => {
    expect(chatModelView({ settings: undefined, failed: true, options: undefined, optionsSettled: false })).toEqual({ kind: 'none' });
    expect(chatModelView({ settings: settings('', ''), failed: false, options: undefined, optionsSettled: false })).toEqual({ kind: 'none' });
  });
});
