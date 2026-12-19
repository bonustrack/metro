import { describe, expect, test } from 'bun:test';
import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import { currentStep, failedWords, latestNote, namesConnector, replyItems, runWords, shownEntries, stepVerb } from '../src/lib/chat-tool-runs.ts';

let next = 0;
const tool = (name: string, over: Partial<ToolPart> = {}): ToolPart => ({ type: 'tool', id: `t${String((next += 1))}`, name, input: '{}', result: 'done', ok: true, ...over });
const text = (words: string): ChatPart => ({ type: 'text', text: words });
const note = (words: string): ChatPart => ({ type: 'text', text: words, note: true });
const connector = (key: string, over: Partial<ToolPart> = {}): ToolPart => tool('mcp__metro__tool_call', { input: JSON.stringify({ calls: [{ tool: `${key}.search`, arguments: { query: 'x' } }] }), ...over });
const names = (key: string): string => (key === 'notion' ? 'Notion' : key);
const shape = (parts: readonly ChatPart[]): string[] => replyItems(parts).map((item) => (item.kind === 'run' ? `run:${String(item.steps.length)}@${String(item.at)}` : `${item.part.type}@${String(item.at)}`));

describe('tool runs in a reply', () => {
  test('tool calls in a row fold into one run, and text between two calls keeps them apart', () => {
    expect(shape([text('First'), tool('Bash'), tool('Read'), tool('Bash'), text('Then'), tool('Bash'), tool('Write'), text('Done')])).toEqual(['text@0', 'run:3@1', 'text@4', 'run:2@5', 'text@7']);
    expect(shape([tool('Bash'), text('  \n '), tool('Read')])).toEqual(['run:2@0']);
    expect(shape([])).toEqual([]);
  });

  test('a single call folds like a run, so every tool call draws the same way', () => {
    expect(shape([text('First'), tool('Bash'), text('Then')])).toEqual(['text@0', 'run:1@1', 'text@2']);
    expect(shape([tool('Bash')])).toEqual(['run:1@0']);
  });

  test('a worker, an approval card, a file and a call that waits for an approval are never folded', () => {
    const waiting = connector('notion', { result: 'needs_approval: https://metro.box/#/stage/emma/approvals/abcde' });
    const approval: ChatPart = { type: 'approval', id: 'abcde', tool: 'Bash', input: '{}', state: 'waiting' };
    expect(shape([tool('Bash'), tool('Agent'), tool('Bash'), tool('Read')])).toEqual(['run:1@0', 'tool@1', 'run:2@2']);
    expect(shape([tool('Bash'), tool('Read'), tool('Task'), tool('Bash')])).toEqual(['run:2@0', 'tool@2', 'run:1@3']);
    expect(shape([tool('Bash'), tool('Read'), approval, tool('Bash'), tool('Read')])).toEqual(['run:2@0', 'approval@2', 'run:2@3']);
    expect(replyItems([tool('Bash'), waiting, tool('Read')]).map((item) => item.kind)).toEqual(['run', 'part', 'run']);
  });

  test('thinking notes join the run of tool calls around them, and a note with no call beside it stays a line of its own', () => {
    expect(shape([note('Checking'), tool('Bash'), note('Now the file'), tool('Read'), note('Got it'), text('Done')])).toEqual(['run:2@0', 'text@5']);
    expect(shape([text('First'), note('Thinking'), text('Then'), note('  '), tool('Bash')])).toEqual(['text@0', 'text@1', 'text@2', 'run:1@4']);
    expect(shape([note('Asking a worker'), tool('Agent'), note('Done')])).toEqual(['text@0', 'tool@1', 'text@2']);
    const [run] = replyItems([note('Checking'), tool('Bash', { id: 'b' }), note('Now the file')]);
    expect(run?.kind === 'run' ? [run.steps.map((step) => step.id), run.entries.map((entry) => entry.at)] : null).toEqual([['b'], [0, 1, 2]]);
  });

  test('while the reply is live, a closed run shows its latest note and its running step; ended, it shows nothing until opened', () => {
    const parts = [note('Checking'), tool('Bash'), note('Now the file'), tool('Read', { ok: null })];
    expect(latestNote(parts)).toBe(2);
    expect(latestNote([...parts, text('Here it is.')])).toBeNull();
    expect(latestNote([...parts, text(' ')])).toBe(2);
    expect(latestNote([tool('Bash')])).toBeNull();
    const [run] = replyItems(parts);
    const entries = run?.kind === 'run' ? run.entries : [];
    expect(shownEntries(entries, false, true, 2).map((entry) => entry.at)).toEqual([2, 3]);
    expect(shownEntries(entries, false, false, 2)).toEqual([]);
    expect(shownEntries(entries, true, false, null).map((entry) => entry.at)).toEqual([0, 1, 2, 3]);
  });

  test('a run says what was done, in the order it first happened, and how many failed', () => {
    expect(runWords([tool('WebSearch'), tool('Bash'), tool('WebSearch'), tool('Bash'), tool('Write'), tool('Bash', { ok: false })], names)).toBe('Searched the web 2 times, ran 3 commands, wrote 1 file');
    expect(runWords([tool('Read'), tool('Grep'), tool('Glob'), tool('Edit'), tool('MultiEdit'), tool('WebFetch'), tool('ToolSearch'), tool('mcp__metro__tool_search'), tool('mcp__metro__skill')], names)).toBe('Read 1 file, searched the files 2 times, edited 2 files, opened 1 page, looked up tools 2 times, loaded 1 skill');
    expect(runWords([connector('notion'), connector('notion'), connector('n8n'), tool('mcp__chat__share_file'), tool('toString')], names)).toBe('Used Notion 2 times, used n8n 1 time, used share_file 1 time, used toString 1 time');
    expect(runWords([connector('100% Co')], names)).toBe('Used 100% Co 1 time');
    const mixed = [tool('Bash', { ok: null }), tool('Bash', { ok: false }), tool('Bash', { ok: false })];
    expect([runWords(mixed, names), failedWords(mixed), failedWords([tool('Bash'), tool('Bash', { ok: null })])]).toEqual(['Ran 3 commands', '2 failed', null]);
  });

  test('a line of an open run starts with what the step did', () => {
    expect([stepVerb(tool('Bash')), stepVerb(tool('WebSearch')), stepVerb(tool('Grep')), stepVerb(tool('mcp__chat__share_file')), stepVerb(tool('constructor'))]).toEqual(['Ran', 'Searched the web', 'Searched the files', 'share_file', 'constructor']);
  });

  test('the current step is the last one still running, only while the reply is live', () => {
    const steps = [tool('Bash'), tool('Read', { ok: null, id: 'first' }), tool('Bash', { ok: null, id: 'last' }), tool('Write')];
    expect(currentStep(steps, true)?.id).toBe('last');
    expect(currentStep(steps, false)).toBeUndefined();
    expect(currentStep([tool('Bash'), tool('Read')], true)).toBeUndefined();
  });

  test('a run needs connector names only when it holds a connector call', () => {
    expect(namesConnector([tool('Bash'), connector('notion')])).toBe(true);
    expect(namesConnector([tool('Bash'), tool('mcp__metro__tool_call', { input: 'not json' })])).toBe(false);
  });
});
