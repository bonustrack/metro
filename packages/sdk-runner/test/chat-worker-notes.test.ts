import { describe, expect, test } from 'bun:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { chatPartOf, type ToolPart } from '@metro-labs/core/chat';
import { ChatParts } from '../src/chat-parts.ts';
import { WORKER_UPDATES } from '../src/chat-rules.ts';
import { RM_RULE } from '../src/rules.ts';
import { chatOptions } from '../src/chat-turn.ts';
import { WorkBook } from '../src/chat-work.ts';
import { runnerConfig } from '../src/config.ts';
import { runnerOptions } from '../src/runner.ts';
import type { MetroTools } from '../src/tool-proxy.ts';

const INTERRUPTED = 'This part of the response was interrupted before it finished.';
const meta = { uuid: 'u', session_id: 's' };
const assistant = (id: string, content: unknown[], parent: string | null = null): SDKMessage => ({ type: 'assistant', message: { id, content }, parent_tool_use_id: parent, ...meta }) as never;
const task = (subtype: string, fields: Record<string, unknown>): SDKMessage => ({ type: 'system', subtype, ...fields, ...meta }) as never;
const note = (thinking: string): Record<string, unknown> => ({ type: 'thinking', thinking, signature: 'sig' });
const call = (id: string, name: string, input: Record<string, unknown>): Record<string, unknown> => ({ type: 'tool_use', id, name, input });

function setUp(): { book: WorkBook; parts: ChatParts; take: (message: SDKMessage) => void; row: () => ToolPart } {
  const book = new WorkBook();
  const parts = new ChatParts(() => undefined, book);
  const take = (message: SDKMessage): void => {
    book.observe(message);
    parts.take(message);
  };
  take(assistant('m1', [call('agent_1', 'Agent', { description: 'Read the logs' })]));
  const row = (): ToolPart => {
    const part = parts.parts[0];
    if (part?.type !== 'tool') throw new Error('no worker row');
    return part;
  };
  return { book, parts, take, row };
}

const inner = (content: unknown[]): SDKMessage => assistant('w', content, 'agent_1');

describe("a running worker's live line shows its latest note", () => {
  test('a browser step never copies the URL into the worker line', () => {
    const { take, row } = setUp();
    take(inner([call('s1', 'mcp__metro__browser', { action: 'open', url: 'https://example.com/?private' })]));
    expect(row()).toMatchObject({ steps: 1, now: 'mcp__metro__browser' });
  });

  test('a note is the live line, and steps still count only tool calls', () => {
    const { take, row } = setUp();
    take(inner([call('s1', 'Bash', { command: 'ls' }), note('  Found three errors, now reading the first.  ')]));
    expect(row()).toMatchObject({ steps: 1, now: 'Bash ls', thought: 'Found three errors, now reading the first.' });
    expect(chatPartOf(row())).toEqual(row());
  });

  test('a note stays the live line while the tools after it run, until a newer note, in the same message or in the next one', () => {
    const { take, row } = setUp();
    take(inner([note('Looking at the logs first.'), call('s1', 'Read', { file_path: '/var/log/syslog' })]));
    expect(row()).toMatchObject({ steps: 1, now: 'Read /var/log/syslog', thought: 'Looking at the logs first.' });
    take(inner([note('**Planning the search**\n\nGrep for ERROR next.')]));
    expect(row()).toMatchObject({ steps: 1, now: 'Read /var/log/syslog', thought: '**Planning the search**\n\nGrep for ERROR next.' });
    take(inner([call('s2', 'Grep', { pattern: 'ERROR' })]));
    expect(row()).toMatchObject({ steps: 2, now: 'Grep ERROR', thought: '**Planning the search**\n\nGrep for ERROR next.' });
    take(inner([note('First.'), call('s3', 'Bash', { command: 'ls' }), note('Second.')]));
    expect(row()).toMatchObject({ steps: 3, now: 'Bash ls', thought: 'Second.' });
  });

  test('a message with only a note is the live line, the interrupted marker and blank thinking never are, and a long note is clipped', () => {
    const { take, row } = setUp();
    take(inner([note('Starting with the config.')]));
    expect(row()).toEqual({ type: 'tool', id: 'agent_1', name: 'Agent', input: '{"description":"Read the logs"}', result: null, ok: null, thought: 'Starting with the config.' });
    take(inner([note(INTERRUPTED)]));
    take(inner([note('  \n'), { type: 'redacted_thinking', data: 'x' }]));
    expect(row().thought).toBe('Starting with the config.');
    take(inner([call('s1', 'Bash', { command: 'ls' }), note(INTERRUPTED)]));
    expect(row()).toMatchObject({ steps: 1, now: 'Bash ls', thought: 'Starting with the config.' });
    take(inner([note('x'.repeat(500))]));
    expect(row().thought).toHaveLength(200);
  });

  test("a worker's short text update is its note too, the latest of text or thinking wins, and the no-response placeholder never is", () => {
    const { take, row } = setUp();
    const said = (text: string): Record<string, unknown> => ({ type: 'text', text });
    take(inner([said('  Found three files; reading the kickoff note first.  '), call('s1', 'Read', { file_path: 'kickoff.md' })]));
    expect(row()).toMatchObject({ steps: 1, now: 'Read kickoff.md', thought: 'Found three files; reading the kickoff note first.' });
    take(inner([note('Checking the dates.')]));
    expect(row().thought).toBe('Checking the dates.');
    take(inner([note('Older.'), said('The dates conflict; comparing the two plans next.')]));
    expect(row().thought).toBe('The dates conflict; comparing the two plans next.');
    take(inner([said('No response requested.')]));
    take(inner([said(' \n'), call('s2', 'Grep', { pattern: 'March' })]));
    expect(row()).toMatchObject({ steps: 2, now: 'Grep March', thought: 'The dates conflict; comparing the two plans next.' });
    take(inner([said('y'.repeat(500))]));
    expect(row().thought).toHaveLength(200);
  });

  test("a background worker's live row carries its note while later tools run", () => {
    const { book, take } = setUp();
    take(task('task_started', { task_id: 'wa', tool_use_id: 'agent_1', description: 'a', is_backgrounded: true }));
    take(inner([call('s1', 'Bash', { command: 'ls' })]));
    take(inner([note('Two files look odd.')]));
    expect(book.workers()).toEqual([{ id: 'agent_1', worker: 'wa', steps: 1, now: 'Bash ls', thought: 'Two files look odd.' }]);
    take(inner([call('s2', 'Read', { file_path: 'a.md' })]));
    expect(book.workers()).toEqual([{ id: 'agent_1', worker: 'wa', steps: 2, now: 'Read a.md', thought: 'Two files look odd.' }]);
  });

  test('a worker an earlier process started shows its note too, kept while later tools run', () => {
    const { book, take } = setUp();
    take(assistant('m2', [call('send_1', 'SendMessage', { to: 'wr', message: 'go on' })]));
    take(task('task_started', { task_id: 'wr', tool_use_id: 'send_1', description: 'resumed' }));
    take(task('background_tasks_changed', { tasks: [{ task_id: 'wr', task_type: 'local_agent', description: 'wr' }] }));
    const woken = (content: unknown[]): SDKMessage => assistant('r', content, 'send_1');
    take(woken([note('Picking up where I stopped.')]));
    expect(book.workers()).toEqual([{ id: 'wr', worker: 'wr', thought: 'Picking up where I stopped.' }]);
    take(woken([call('r1', 'Bash', { command: 'ls' }), note(INTERRUPTED)]));
    expect(book.workers()).toEqual([{ id: 'wr', worker: 'wr', steps: 1, now: 'Bash ls', thought: 'Picking up where I stopped.' }]);
    take(woken([note('One more check.')]));
    expect(book.workers()).toEqual([{ id: 'wr', worker: 'wr', steps: 1, now: 'Bash ls', thought: 'One more check.' }]);
  });
});

describe('chat workers are asked for those notes', () => {
  const cfg = runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME: '/home/agent' }, '/tmp');
  const tools: MetroTools = { config: { type: 'sdk', name: 'metro', instance: null as never }, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined };
  const deny = (): Promise<{ behavior: 'deny'; message: string }> => Promise.resolve({ behavior: 'deny', message: 'no' });

  test("Claude Code's subagent prompt flag carries the line in every chat, never the main thread's prompt, and the runner's own session has none", () => {
    for (const live of [false, true]) {
      const options = chatOptions(cfg, tools.config, null, deny, {}, null, live);
      expect(options.extraArgs).toEqual({ 'append-subagent-system-prompt': `${WORKER_UPDATES}\n\n${RM_RULE}` });
      const prompt = options.systemPrompt;
      expect(!Array.isArray(prompt) && typeof prompt === 'object' && prompt.type === 'preset' ? prompt.append : '').not.toContain(WORKER_UPDATES);
    }
    expect(runnerOptions(cfg, tools, deny, null, {}).extraArgs).toEqual({ 'system-prompt-snapshot': 'off', 'append-subagent-system-prompt': RM_RULE });
  });

  test('the rm rule never offers a recursive delete in place of a glob', () => {
    expect(RM_RULE).not.toMatch(/\brm\s+(-\S+\s+)*(-[a-z]*r|--recursive)/i);
    expect(RM_RULE).toContain('rm -f /full/path/out/*');
  });
});
