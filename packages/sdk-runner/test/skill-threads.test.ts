import { describe, expect, test } from 'bun:test';
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolRequest, CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { SkillThreads } from '../src/skill-threads.ts';
import { metroTools } from '../src/tool-proxy.ts';

const signal = new AbortController().signal;

function before(threads: SkillThreads, tool: string, id: string, agent?: string): Promise<unknown> {
  const hook: HookCallback | undefined = threads.matcher.hooks[0];
  if (hook === undefined) throw new Error('no hook');
  return hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { name: 'report' }, tool_use_id: id, session_id: 's', transcript_path: '', cwd: '', ...(agent === undefined ? {} : { agent_id: agent }) } as never, id, { signal });
}

const call = (id: string | null, name = 'skill'): CallToolRequest['params'] => ({ name, arguments: { name: 'report' }, _meta: id === null ? {} : { 'claudecode/toolUseId': id } });

describe('which thread loaded a skill', () => {
  test('the hook before the call says main or worker, and the call carries it once, beside what Claude Code sent', async () => {
    const threads = new SkillThreads('metro');
    expect(threads.matcher.matcher).toBe('mcp__metro__.*');
    await before(threads, 'mcp__metro__skill', 'toolu_main');
    await before(threads, 'mcp__metro__skill', 'toolu_worker', 'a1b2');
    expect(threads.marked(call('toolu_main'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_main', 'box.metro/thread': 'main' });
    expect(threads.marked(call('toolu_worker'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_worker', 'box.metro/thread': 'worker' });
    expect(threads.marked(call('toolu_main'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_main' });
  });

  test('nothing is said when Metro did not see the call start, for another tool, or with no tool use id', async () => {
    const threads = new SkillThreads('metro');
    await before(threads, 'mcp__metro__skill_file', 'toolu_file');
    await before(threads, 'mcp__metro__send', 'toolu_send');
    expect(threads.marked(call('toolu_file', 'skill_file'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_file' });
    expect(threads.marked(call('toolu_send', 'send'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_send' });
    expect(threads.marked(call('toolu_unseen'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_unseen' });
    expect(threads.marked(call(null))._meta).toEqual({});
    const bare = { name: 'skill', arguments: {} };
    expect(threads.marked(bare)).toBe(bare);
  });

  test('keeps at most 256 calls it never saw arrive, the oldest going first', async () => {
    const threads = new SkillThreads('metro');
    for (let i = 0; i < 300; i += 1) await before(threads, 'mcp__metro__skill', `toolu_${String(i)}`);
    expect(threads.marked(call('toolu_0'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_0' });
    expect(threads.marked(call('toolu_299'))._meta).toEqual({ 'claudecode/toolUseId': 'toolu_299', 'box.metro/thread': 'main' });
  });

  test('the session proxy passes the thread on to metro with the call', async () => {
    const seen: CallToolRequest['params'][] = [];
    const source = {
      instructions: undefined,
      listTools: (): Promise<ListToolsResult> => Promise.resolve({ tools: [{ name: 'skill', inputSchema: { type: 'object' } }] }),
      callTool: (params: CallToolRequest['params']): Promise<CallToolResult> => {
        seen.push(params);
        return Promise.resolve({ content: [{ type: 'text', text: 'Skill report, revision 1, from metro.box.' }] });
      },
    };
    const tools = metroTools(source);
    const hook = tools.threads.hooks[0];
    if (hook === undefined) throw new Error('no hook');
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'mcp__metro__skill', tool_input: {}, tool_use_id: 'toolu_w', agent_id: 'w1', session_id: 's', transcript_path: '', cwd: '' } as never, 'toolu_w', { signal });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'claude', version: '0' });
    await Promise.all([tools.config.instance.connect(a), client.connect(b)]);
    await client.callTool({ name: 'skill', arguments: { name: 'report' }, _meta: { 'claudecode/toolUseId': 'toolu_w' } });
    expect(seen.map((params) => params._meta)).toEqual([{ 'claudecode/toolUseId': 'toolu_w', 'box.metro/thread': 'worker' }]);
    await client.close();
  });

  test('also names the thread of memory and of any tool mcp.metro.box marks for the box to forward, learned from the tool list, never of another metro tool', async () => {
    const seen: CallToolRequest['params'][] = [];
    const listed: ListToolsResult = {
      tools: [
        { name: 'memory', inputSchema: { type: 'object' }, _meta: { 'box.metro/forward': true } },
        { name: 'notes_read', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true }, _meta: { 'box.metro/forward': true } },
        { name: 'send', inputSchema: { type: 'object' } },
      ],
    };
    const source = {
      instructions: undefined,
      listTools: (): Promise<ListToolsResult> => Promise.resolve(listed),
      callTool: (params: CallToolRequest['params']): Promise<CallToolResult> => {
        seen.push(params);
        return Promise.resolve({ content: [{ type: 'text', text: 'ok' }] });
      },
    };
    const tools = metroTools(source);
    const hook = tools.threads.hooks[0];
    if (hook === undefined) throw new Error('no hook');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'claude', version: '0' });
    await Promise.all([tools.config.instance.connect(a), client.connect(b)]);
    await client.listTools();
    expect(tools.readOnly('notes_read')).toBe(true);
    for (const [tool, id, agent] of [['memory', 'toolu_m', undefined], ['notes_read', 'toolu_n', 'w1'], ['send', 'toolu_s', undefined]] as const)
      await hook({ hook_event_name: 'PreToolUse', tool_name: `mcp__metro__${tool}`, tool_input: {}, tool_use_id: id, session_id: 's', transcript_path: '', cwd: '', ...(agent === undefined ? {} : { agent_id: agent }) } as never, id, { signal });
    await client.callTool({ name: 'memory', arguments: { command: 'view', path: '/memories' }, _meta: { 'claudecode/toolUseId': 'toolu_m' } });
    await client.callTool({ name: 'notes_read', arguments: {}, _meta: { 'claudecode/toolUseId': 'toolu_n' } });
    await client.callTool({ name: 'send', arguments: {}, _meta: { 'claudecode/toolUseId': 'toolu_s' } });
    expect(seen.map((params) => params._meta)).toEqual([
      { 'claudecode/toolUseId': 'toolu_m', 'box.metro/thread': 'main' },
      { 'claudecode/toolUseId': 'toolu_n', 'box.metro/thread': 'worker' },
      { 'claudecode/toolUseId': 'toolu_s' },
    ]);
    await client.close();
  });
});
