import { describe, expect, test } from 'bun:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { chatPartOf, type TurnEvent } from '@metro-labs/core/chat';
import { ChatParts } from '../src/chat-parts.ts';
import { WorkBook } from '../src/chat-work.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatHeaders, ChatHeaders } from '../src/chat-headers.ts';
import { chatEnv, chatOptions, inForeground, kept } from '../src/chat-turn.ts';
import { runnerConfig } from '../src/config.ts';
import { FRONT_RULES, WORKER_MODEL_RULE } from '../src/rules.ts';

const main = { parent_tool_use_id: null, uuid: 'u', session_id: 's' };
const stream = (event: Record<string, unknown>, parent: string | null = null): SDKMessage => ({ type: 'stream_event', event, ...main, parent_tool_use_id: parent }) as never;
const assistant = (id: string, content: unknown[]): SDKMessage => ({ type: 'assistant', message: { id, content }, ...main }) as never;
const user = (content: unknown[]): SDKMessage => ({ type: 'user', message: { role: 'user', content }, ...main }) as never;

function collect(): { parts: { take: (message: SDKMessage) => void; readonly parts: ChatParts['parts']; ask: ChatParts['ask']; answered: ChatParts['answered']; readonly spoken: number }; events: TurnEvent[] } {
  const events: TurnEvent[] = [];
  const book = new WorkBook();
  const parts = new ChatParts((e) => events.push(e), book);
  const take = (message: SDKMessage): void => {
    book.observe(message);
    parts.take(message);
  };
  return { parts: { take, get parts() { return parts.parts; }, ask: (id, tool, input, reason) => parts.ask(id, tool, input, reason), answered: (n, state) => { parts.answered(n, state); }, get spoken() { return parts.spoken; } }, events };
}

describe('the chat turn reads the SDK stream into parts', () => {
  test('streamed text arrives as deltas, a tool call gets its input and result, and the final message adds no copy', () => {
    const { parts, events } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
    parts.take(stream({ type: 'content_block_start', index: 0, content_block: { type: 'redacted_thinking', data: 'secret' } }));
    parts.take(stream({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'secret' } }));
    parts.take(stream({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }));
    parts.take(stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Let me ' } }));
    parts.take(stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'check.' } }));
    parts.take(stream({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tool_1', name: 'Bash' } }));
    parts.take(assistant('m1', [{ type: 'text', text: 'Let me check.' }]));
    parts.take(assistant('m1', [{ type: 'tool_use', id: 'tool_1', name: 'Bash', input: { command: 'date' } }]));
    parts.take(user([{ type: 'tool_result', tool_use_id: 'tool_1', content: [{ type: 'text', text: 'Fri' }], is_error: false }]));
    expect(parts.parts).toEqual([
      { type: 'text', text: 'Let me check.' },
      { type: 'tool', id: 'tool_1', name: 'Bash', input: '{"command":"date"}', result: 'Fri', ok: true },
    ]);
    expect(events.filter((e) => e.t === 'delta').map((e) => (e.t === 'delta' ? e.d : ''))).toEqual(['Let me ', 'check.']);
    expect(JSON.stringify(events)).not.toContain('secret');
  });

  test('a message that was not streamed still shows its text and tools', () => {
    const { parts } = collect();
    parts.take(assistant('m2', [{ type: 'text', text: 'Done.' }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/a' } }]));
    parts.take(user([{ type: 'tool_result', tool_use_id: 't2', content: 'boom', is_error: true }]));
    expect(parts.parts).toEqual([{ type: 'text', text: 'Done.' }, { type: 'tool', id: 't2', name: 'Read', input: '{"file_path":"/a"}', result: 'boom', ok: false }]);
  });

  test('a worker’s own messages stay out of the chat', () => {
    const { parts } = collect();
    parts.take(stream({ type: 'message_start', message: { id: 'w1' } }, 'tool_9'));
    parts.take(stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'inner' } }, 'tool_9'));
    parts.take({ type: 'assistant', message: { id: 'w1', content: [{ type: 'text', text: 'inner' }] }, ...main, parent_tool_use_id: 'tool_9' } as never);
    expect(parts.parts).toEqual([]);
  });

  test('an approval waits as a part and then shows its answer', () => {
    const { parts, events } = collect();
    const n = parts.ask('abcde', 'Bash', { command: 'rm -rf /tmp/x' });
    expect(n).toBe(0);
    parts.answered(0, 'allowed');
    expect(parts.parts).toEqual([{ type: 'approval', id: 'abcde', tool: 'Bash', input: '{"command":"rm -rf /tmp/x"}', state: 'allowed' }]);
    expect(events).toHaveLength(2);
  });

  test('an approval keeps the reason Claude Code gave, through the daemon and the answer', () => {
    const { parts } = collect();
    parts.ask('abcde', 'Bash', {}, 'Dangerous rm operation');
    parts.answered(0, 'denied');
    expect(parts.parts).toEqual([{ type: 'approval', id: 'abcde', tool: 'Bash', input: '', reason: 'Dangerous rm operation', state: 'denied' }]);
    expect(chatPartOf(parts.parts[0])).toEqual(parts.parts[0] ?? null);
  });

  test('a video approval keeps no reason, which could quote the prompt the chat record leaves out', () => {
    const { parts } = collect();
    const tool = 'mcp__metro__generate_video';
    parts.ask('abcde', tool, { prompt: 'private' }, 'A hook asked about "private"');
    expect(parts.parts[0]).not.toHaveProperty('reason');
    const saved = chatPartOf({ type: 'approval', id: 'abcde', tool, input: '{"prompt":"private"}', reason: 'A hook asked about "private"', state: 'waiting' });
    expect(saved).toEqual({ type: 'approval', id: 'abcde', tool, input: '', state: 'waiting' });
  });

  test('tool ids and names the daemon would refuse are made safe, and the result still finds its call', () => {
    const { parts, events } = collect();
    parts.take(assistant('m2', [{ type: 'tool_use', id: 'call|1 x', name: 'mcp__my server__do/it', input: {} }]));
    parts.take(user([{ type: 'tool_result', tool_use_id: 'call|1 x', content: 'ok' }]));
    expect(parts.ask('abcde', 'x'.repeat(300), {})).toBe(1);
    expect(parts.parts).toEqual([
      { type: 'tool', id: 'call_1_x', name: 'mcp__my_server__do_it', input: '', result: 'ok', ok: true },
      { type: 'approval', id: 'abcde', tool: 'x'.repeat(128), input: '', state: 'waiting' },
    ]);
    expect(events.filter((e): e is Extract<TurnEvent, { t: 'part' }> => e.t === 'part').every((e) => chatPartOf(e.part) !== null)).toBe(true);
  });

  test("the chat session gets Metro's tools from the in-process metro server, held to the Gateway page model", () => {
    const cfg = runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', METRO_RUNNER_MODEL: 'claude-sonnet-5-5', HOME: '/home/agent' }, '/');
    const metro = { type: 'sdk', name: 'metro', instance: null as never } as const;
    const options = chatOptions(cfg, metro, null, () => Promise.resolve({ behavior: 'deny', message: 'no' }), {});
    expect(options.mcpServers).toEqual({ metro });
    expect(options.model).toBe('claude-sonnet-5-5');
    expect(options.env).toMatchObject({ METRO_SESSION: 'chat' });
    const prompt = options.systemPrompt;
    expect(typeof prompt === 'object' && !Array.isArray(prompt) && prompt.type === 'preset' ? (prompt.append ?? '') : '').toContain(WORKER_MODEL_RULE);
    expect(FRONT_RULES).toContain(WORKER_MODEL_RULE);
    expect(WORKER_MODEL_RULE).toContain('opus, sonnet, haiku or fable');
  });

  test('the chat session runs without the model pins and is marked as a chat for the hooks', () => {
    const env = chatEnv({ ANTHROPIC_MODEL: 'x', CLAUDE_CODE_SUBAGENT_MODEL: 'y', HOME: '/home/agent' });
    expect(env).toMatchObject({ HOME: '/home/agent', METRO_SESSION: 'chat', DISABLE_AUTOUPDATER: '1' });
    expect(env.ANTHROPIC_MODEL).toBeUndefined();
    expect(env.CLAUDE_CODE_SUBAGENT_MODEL).toBeUndefined();
  });

  test("the chat's first call waits for no server, since Metro's tools are in process, unless the box chose a wait", () => {
    expect(chatEnv({}).CLAUDE_CODE_MCP_STARTUP_WAIT_MS).toBe('0');
    expect(chatEnv({ CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '500' }).CLAUDE_CODE_MCP_STARTUP_WAIT_MS).toBe('500');
  });

  test('a chat resumes its session only while its transcript is still on the box', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-chat-claude-'));
    try {
      expect(kept(dir, '/home/agent', 'a7fb5be2-f586-40cd-a384-7121b757f759')).toBeNull();
      mkdirSync(join(dir, 'projects', '-home-agent'), { recursive: true });
      expect(kept(dir, '/home/agent', 'a7fb5be2-f586-40cd-a384-7121b757f759')).toBeNull();
      writeFileSync(join(dir, 'projects', '-home-agent', 'a7fb5be2-f586-40cd-a384-7121b757f759.jsonl'), '{}\n');
      expect(kept(dir, '/home/agent', 'a7fb5be2-f586-40cd-a384-7121b757f759')).toBe('a7fb5be2-f586-40cd-a384-7121b757f759');
      expect(kept(dir, '/home/other', 'a7fb5be2-f586-40cd-a384-7121b757f759')).toBeNull();
      expect(kept(dir, '/home/agent', null)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('subagents and effort in a web chat', () => {
  test('a worker always runs in the foreground in a chat, because the chat process ends with its reply', async () => {
    const pre = (tool_input: unknown, tool_name = 'Agent'): Parameters<typeof inForeground>[0] => ({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '' }) as never;
    const signal = new AbortController().signal;
    expect(await inForeground(pre({ description: 'd', prompt: 'p', run_in_background: true }), 't', { signal })).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { description: 'd', prompt: 'p', run_in_background: false } } });
    expect(await inForeground(pre({ prompt: 'p' }), 't', { signal })).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { prompt: 'p', run_in_background: false } } });
    expect(await inForeground(pre({ prompt: 'p' }, 'Task'), 't', { signal })).toMatchObject({ hookSpecificOutput: { updatedInput: { run_in_background: false } } });
    for (const other of ['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskOutput', 'mcp__x__Agent', 'Bash']) expect(await inForeground(pre({ subject: 's' }, other), 't', { signal })).toEqual({});
    expect(await inForeground(pre('not an object'), 't', { signal })).toEqual({});
    expect(await inForeground({ hook_event_name: 'PostToolUse' } as never, 't', { signal })).toEqual({});
    const hooks = chatOptions(runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME: '/home/agent' }, '/'), { type: 'sdk', name: 'metro', instance: null as never }, null, () => Promise.resolve({ behavior: 'deny', message: 'no' })).hooks?.PreToolUse ?? [];
    expect(hooks.map((h) => [h.matcher, h.hooks.includes(inForeground)])).toEqual([['Agent|Task', true], ['Agent|Task|SendMessage', false], ['SendMessage|Read', false]]);
  });

  test("a worker's row shows the report it handed back, not the harness note the model reads", () => {
    const { parts } = collect();
    const inner = (content: unknown[]): SDKMessage => ({ type: 'assistant', message: { id: 'w1', content }, parent_tool_use_id: 'tool_w', uuid: 'u', session_id: 's' }) as never;
    parts.take(assistant('m1', [{ type: 'tool_use', id: 'tool_w', name: 'Agent', input: { description: 'Poem' } }, { type: 'tool_use', id: 'tool_x', name: 'Agent', input: {} }]));
    parts.take(inner([{ type: 'tool_use', id: 'h1', name: 'SubagentHandback', input: { message: '   ' } }]));
    parts.take(inner([{ type: 'tool_use', id: 'h2', name: 'SubagentHandback', input: { message: 'Soft rain.' } }]));
    const note = "This agent's report was delivered to you as a message from a1. agentId: a1";
    parts.take(user([{ type: 'tool_result', tool_use_id: 'tool_w', content: [{ type: 'text', text: note }] }, { type: 'tool_result', tool_use_id: 'tool_x', content: note }]));
    expect(parts.parts.map((part) => (part.type === 'tool' ? [part.result, part.ok, part.steps ?? 0] : null))).toEqual([['Soft rain.', true, 0], [note, true, 0]]);
  });

  test('a started worker gives its id to its own Agent row only, so the page can open its steps', () => {
    const { parts } = collect();
    const started = (tool: string | undefined, task: string): SDKMessage => ({ type: 'system', subtype: 'task_started', task_id: task, ...(tool === undefined ? {} : { tool_use_id: tool }), description: 'd', uuid: 'u', session_id: 's' }) as never;
    parts.take(assistant('m1', [{ type: 'tool_use', id: 'tool_a', name: 'Agent', input: { description: 'List files' } }, { type: 'tool_use', id: 'tool_b', name: 'Agent', input: {} }]));
    parts.take(started('tool_a', 'a765887d700d56a5e'));
    parts.take(started('tool_b', '../escape'));
    parts.take(started('tool_missing', 'b1'));
    parts.take(started(undefined, 'c1'));
    expect(parts.parts.map((part) => (part.type === 'tool' ? (part.worker ?? null) : null))).toEqual(['a765887d700d56a5e', null]);
    expect(chatPartOf(parts.parts[0])).toEqual(parts.parts[0] ?? null);
  });

  test('a subagent shows its step count, its latest step and its latest words as a note on its own row, never its own rows or its streamed text', () => {
    const { parts, events } = collect();
    const sub = (content: unknown[]): SDKMessage => ({ type: 'assistant', message: { id: 'sm', content }, parent_tool_use_id: 'agent_1', uuid: 'u', session_id: 's' }) as never;
    parts.take(assistant('m1', [{ type: 'tool_use', id: 'agent_1', name: 'Agent', input: { description: 'Read the logs', prompt: 'Look at the logs' } }]));
    parts.take(sub([{ type: 'text', text: 'Reading the logs first.' }, { type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'ls   -la\n/var/log' } }]));
    parts.take(sub([{ type: 'tool_use', id: 's2', name: 'Read', input: { file_path: '/var/log/syslog' } }]));
    parts.take(sub([{ type: 'tool_use', id: 's3', name: 'SubagentHandback', input: { report: 'done' } }]));
    parts.take(stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'sub stream' } }, 'agent_1'));
    parts.take(user([{ type: 'tool_result', tool_use_id: 'agent_1', content: 'Done: 3 errors', is_error: false }]));
    expect(parts.parts).toEqual([{ type: 'tool', id: 'agent_1', name: 'Agent', input: '{"description":"Read the logs","prompt":"Look at the logs"}', result: 'Done: 3 errors', ok: true, steps: 2, now: 'Read /var/log/syslog', thought: 'Reading the logs first.' }]);
    expect(JSON.stringify(events)).not.toContain('sub stream');
    expect(chatPartOf(parts.parts[0])).toEqual(parts.parts[0] ?? null);
  });

  test("a background worker's row stays open until its task ends: a stopped one never reads as done", () => {
    const { parts } = collect();
    const task = (subtype: string, fields: Record<string, unknown>): SDKMessage => ({ type: 'system', subtype, ...fields, uuid: 'u', session_id: 's' }) as never;
    const launched = 'Async agent launched successfully.';
    parts.take(assistant('m1', ['a', 'b', 'c', 'd'].map((id) => ({ type: 'tool_use', id: `tool_${id}`, name: 'Agent', input: { description: id } }))));
    for (const id of ['a', 'b', 'c']) parts.take(task('task_started', { task_id: `w${id}`, tool_use_id: `tool_${id}`, description: id, is_backgrounded: true }));
    parts.take(task('task_started', { task_id: 'wd', tool_use_id: 'tool_d', description: 'd', is_backgrounded: false }));
    parts.take(user(['a', 'b', 'c', 'd'].map((id) => ({ type: 'tool_result', tool_use_id: `tool_${id}`, content: launched }))));
    expect(parts.parts.map((part) => (part.type === 'tool' ? part.result : 'x'))).toEqual([null, null, null, launched]);
    parts.take(task('task_updated', { task_id: 'wd', patch: { is_backgrounded: true } }));
    parts.take({ type: 'assistant', message: { id: 'w', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: 'Moved 42 rows.' } }] }, parent_tool_use_id: 'tool_a', uuid: 'u', session_id: 's' } as never);
    parts.take(task('task_notification', { task_id: 'wa', tool_use_id: 'tool_a', status: 'completed', output_file: '', summary: 'a done' }));
    parts.take(task('task_notification', { task_id: 'wb', status: 'failed', output_file: '', summary: 'b failed: rate limited' }));
    parts.take(task('task_notification', { task_id: 'wc', tool_use_id: 'tool_c', status: 'stopped', output_file: '', summary: 'c stopped' }));
    expect(parts.parts.map((part) => (part.type === 'tool' ? [part.result, part.ok] : null))).toEqual([['Moved 42 rows.', true], ['b failed: rate limited', false], [null, null], [null, null]]);
  });

  test('a worker an earlier process started and SendMessage woke up reads as running, by its id, with its new steps, until its task ends; a worker started inside a worker does not', () => {
    const book = new WorkBook();
    const parts = new ChatParts(() => undefined, book);
    const take = (message: SDKMessage): void => {
      book.observe(message);
      parts.take(message);
    };
    const task = (subtype: string, fields: Record<string, unknown>): SDKMessage => ({ type: 'system', subtype, ...fields, uuid: 'u', session_id: 's' }) as never;
    const running = (ids: string[]): SDKMessage => task('background_tasks_changed', { tasks: ids.map((id) => ({ task_id: id, task_type: id.startsWith('mcp') ? 'mcp_task' : 'local_agent', description: id })) });
    take(assistant('m1', [{ type: 'tool_use', id: 'tool_a', name: 'Agent', input: { description: 'a' } }, { type: 'tool_use', id: 'send_1', name: 'SendMessage', input: { to: 'wr', message: 'go on' } }]));
    take(task('task_started', { task_id: 'wa', tool_use_id: 'tool_a', description: 'a', is_backgrounded: true }));
    take(task('task_started', { task_id: 'wr', tool_use_id: 'send_1', description: 'resumed' }));
    take({ type: 'assistant', message: { id: 'in', content: [{ type: 'tool_use', id: 'sub_1', name: 'Agent', input: { description: 'sub' } }] }, parent_tool_use_id: 'tool_a', uuid: 'u', session_id: 's' } as never);
    take(task('task_started', { task_id: 'ws', tool_use_id: 'sub_1', description: 'sub' }));
    take(running(['wa', 'wr', 'ws', 'mcp:1']));
    expect(book.workers().map((worker) => [worker.id, worker.worker])).toEqual([['tool_a', 'wa'], ['wr', 'wr']]);
    take({ type: 'assistant', message: { id: 'r1', content: [{ type: 'tool_use', id: 'r_1', name: 'Read', input: { file_path: 'a.md' } }, { type: 'tool_use', id: 'r_2', name: 'Bash', input: { command: 'ls' } }] }, parent_tool_use_id: 'send_1', uuid: 'u', session_id: 's' } as never);
    expect(book.workers().find((worker) => worker.id === 'wr')).toEqual({ id: 'wr', worker: 'wr', steps: 2, now: 'Bash ls' });
    take(task('task_notification', { task_id: 'wr', tool_use_id: 'send_1', status: 'completed', output_file: '', summary: 'done' }));
    take(running(['wa', 'ws']));
    expect(book.workers().map((worker) => worker.id)).toEqual(['tool_a']);
  });

  test("a worker's tokens are the SDK's count for its task plus those of the workers it started, with a count for each worker under it at any depth", () => {
    const { parts } = collect();
    const task = (subtype: string, fields: Record<string, unknown>): SDKMessage => ({ type: 'system', subtype, ...fields, uuid: 'u', session_id: 's' }) as never;
    const usage = (total: number): Record<string, unknown> => ({ usage: { total_tokens: total, tool_uses: 1, duration_ms: 10 } });
    const inner = (parent: string, content: unknown[]): SDKMessage => ({ type: 'assistant', message: { id: `m-${parent}`, content }, parent_tool_use_id: parent, uuid: 'u', session_id: 's' }) as never;
    const tokens = (): (number | undefined)[] => parts.parts.map((part) => (part.type === 'tool' ? part.tokens : undefined));
    const under = (): Record<string, number> | undefined => parts.parts.flatMap((part) => (part.type === 'tool' ? [part.under] : []))[0];
    parts.take(assistant('m1', ['a', 'b'].map((id) => ({ type: 'tool_use', id: `tool_${id}`, name: 'Agent', input: { description: id } }))));
    parts.take(task('task_started', { task_id: 'wa', tool_use_id: 'tool_a', description: 'a', is_backgrounded: true }));
    parts.take(task('task_started', { task_id: 'wb', tool_use_id: 'tool_b', description: 'b', is_backgrounded: true }));
    parts.take(task('task_progress', { task_id: 'wa', tool_use_id: 'tool_a', description: 'a', ...usage(1_200) }));
    expect(tokens()).toEqual([1_200, undefined]);
    expect(under()).toBeUndefined();
    parts.take(inner('tool_a', [{ type: 'tool_use', id: 'sub_1', name: 'Agent', input: { description: 'sub' } }]));
    parts.take(task('task_started', { task_id: 'ws', tool_use_id: 'sub_1', description: 'sub' }));
    parts.take(task('task_progress', { task_id: 'ws', tool_use_id: 'sub_1', description: 'sub', ...usage(300) }));
    parts.take(inner('sub_1', [{ type: 'tool_use', id: 'sub_2', name: 'Task', input: {} }]));
    parts.take(task('task_started', { task_id: 'wt', tool_use_id: 'sub_2', description: 'deeper' }));
    parts.take(task('task_notification', { task_id: 'wt', tool_use_id: 'sub_2', status: 'completed', output_file: '', summary: 'ok', ...usage(50) }));
    parts.take(task('task_progress', { task_id: 'wa', tool_use_id: 'tool_a', description: 'a', ...usage(2_000) }));
    expect(tokens()).toEqual([2_350, undefined]);
    expect(under()).toEqual({ sub_1: 350, sub_2: 50 });
    parts.take(task('task_progress', { task_id: 'wb', description: 'b', ...usage(40) }));
    parts.take(task('task_progress', { task_id: 'stray', tool_use_id: 'nobody', description: 'x', ...usage(9_999) }));
    parts.take(task('task_progress', { task_id: 'wb', description: 'b', usage: { total_tokens: -5, tool_uses: 0, duration_ms: 0 } }));
    expect(tokens()).toEqual([2_350, 40]);
    parts.take(task('task_notification', { task_id: 'wa', tool_use_id: 'tool_a', status: 'completed', output_file: '', summary: 'a done', ...usage(2_500) }));
    expect(tokens()).toEqual([2_850, 40]);
    expect(chatPartOf(parts.parts[0])).toEqual(parts.parts[0] ?? null);
  });

  test('a pass never shows as an answer, streamed or whole, while a run that may pass gives it as written', () => {
    const answered = (answers: boolean): { said: string[]; spoken: number; events: TurnEvent[] } => {
      const events: TurnEvent[] = [];
      const parts = new ChatParts((event) => events.push(event), new WorkBook(), 'm', answers);
      parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
      parts.take(stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
      for (const text of ['[pa', 'ss', ']']) parts.take(stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }));
      parts.take(stream({ type: 'content_block_stop', index: 0 }));
      parts.take(assistant('m2', [{ type: 'text', text: ' [PASS]\n' }, { type: 'text', text: '[a link](https://metro.box)' }]));
      return { said: parts.parts.map((part) => (part.type === 'text' ? part.text : part.type)), spoken: parts.spoken, events };
    };
    expect(answered(true)).toMatchObject({ said: ['[a link](https://metro.box)'], spoken: 1 });
    expect(JSON.stringify(answered(true).events).toLowerCase()).not.toContain('pass');
    expect(answered(false)).toMatchObject({ said: ['[pass]', ' [PASS]\n', '[a link](https://metro.box)'], spoken: 3 });
  });

  test('Claude Code\'s "No response requested." never shows as a reply, while a short "No" still does', () => {
    const { parts, events } = collect();
    const block = (index: number, ...chunks: string[]): void => {
      parts.take(stream({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }));
      for (const chunk of chunks) parts.take(stream({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: chunk } }));
      parts.take(stream({ type: 'content_block_stop', index }));
    };
    parts.take(stream({ type: 'message_start', message: { id: 'm1' } }));
    block(0, 'No response', ' requested.');
    block(1, '  ');
    block(2, 'No');
    block(3, 'No', ' problem, done.');
    parts.take(assistant('m2', [{ type: 'text', text: ' No response requested.\n' }]));
    expect(parts.parts).toEqual([{ type: 'text', text: 'No' }, { type: 'text', text: 'No problem, done.' }]);
    expect(parts.spoken).toBe(2);
    expect(JSON.stringify(events)).not.toContain('requested');
  });

  test('a chosen effort and model are custom headers after the agent key, and none leaves the environment as it is', () => {
    const env = { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: k' };
    const pick = { connection: 'connAAAAAAA', model: 'deepseek/v4:free' };
    expect(new ChatHeaders(env.ANTHROPIC_CUSTOM_HEADERS, { effort: 'high', model: null }).env(env).ANTHROPIC_CUSTOM_HEADERS).toBe('x-metro-key: k\nx-metro-effort: high');
    expect(new ChatHeaders(undefined, { effort: 'max', model: null }).env({}).ANTHROPIC_CUSTOM_HEADERS).toBe('x-metro-effort: max');
    expect(new ChatHeaders(env.ANTHROPIC_CUSTOM_HEADERS, { effort: null, model: null }).env(env)).toBe(env);
    expect(chatHeaders('x-metro-key: k', { effort: 'low', model: pick })).toBe('x-metro-key: k\nx-metro-effort: low\nx-metro-model: connAAAAAAA/deepseek/v4:free');
    expect(chatHeaders('x-metro-key: k\nX-Metro-Model: connBBBBBBB/old\nx-metro-effort: max', { effort: null, model: null })).toBe('x-metro-key: k');
  });

  test('the chat a session answers goes with every model request, kept through every later choice, and only this session names it', async () => {
    const applied: unknown[] = [];
    const session = { applyFlagSettings: (settings: unknown) => { applied.push(settings); return Promise.resolve(); } };
    const headers = new ChatHeaders('x-metro-key: k\nx-metro-chat: chatFORGED1', { effort: null, model: null, chat: 'chat0000001' });
    expect(headers.env({}).ANTHROPIC_CUSTOM_HEADERS).toBe('x-metro-key: k\nx-metro-chat: chat0000001');
    await headers.follow(session, { effort: 'high', model: null });
    expect(applied).toEqual([{ env: { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: k\nx-metro-chat: chat0000001\nx-metro-effort: high' } }]);
    expect(new ChatHeaders('x-metro-key: k\nx-metro-chat: chatFORGED1', { effort: null, model: null }).env({}).ANTHROPIC_CUSTOM_HEADERS).toBe('x-metro-key: k');
  });

  test('a later message with another choice changes the headers of the running session once, and the agent key stays', async () => {
    const applied: unknown[] = [];
    const session = { applyFlagSettings: (settings: unknown) => { applied.push(settings); return Promise.resolve(); } };
    const pick = { connection: 'connAAAAAAA', model: 'gpt-6.3' };
    const headers = new ChatHeaders('x-metro-key: k', { effort: null, model: null });
    await headers.follow(session, { effort: null, model: null });
    await headers.follow(session, { effort: null, model: pick });
    await headers.follow(session, { effort: null, model: pick });
    await headers.follow(session, { effort: 'high', model: null });
    await headers.follow(session, { effort: null, model: null });
    expect(applied).toEqual([
      { env: { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: k\nx-metro-model: connAAAAAAA/gpt-6.3' } },
      { env: { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: k\nx-metro-effort: high' } },
      { env: { ANTHROPIC_CUSTOM_HEADERS: 'x-metro-key: k' } },
    ]);
  });
});
