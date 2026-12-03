import { describe, expect, test } from 'bun:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ChatAskers, CONNECTOR_CALL, type CallLine } from '../src/chat-askers.ts';

const ids = { uuid: 'u', session_id: 's' };
const signal = new AbortController().signal;
const started = (task: string, tool?: string): SDKMessage => ({ type: 'system', subtype: 'task_started', task_id: task, ...(tool === undefined ? {} : { tool_use_id: tool }), description: 'd', ...ids }) as never;
const ended = (task: string, tool?: string): SDKMessage => ({ type: 'system', subtype: 'task_notification', task_id: task, ...(tool === undefined ? {} : { tool_use_id: tool }), status: 'completed', output_file: '', summary: 's', ...ids }) as never;
const pre = (tool: string, id: string, agent?: string) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {}, tool_use_id: id, session_id: 's', transcript_path: '', cwd: '', ...(agent === undefined ? {} : { agent_id: agent }) }) as never;

function made(main: string[] = ['m1'], waitMs = 40): { askers: ChatAskers; lines: CallLine[] } {
  const lines: CallLine[] = [];
  const askers = new ChatAskers(() => main, (line) => { lines.push(line); }, waitMs);
  return { askers, lines };
}

describe('who a chat call works for', () => {
  test('a worker that started before Metro knew its message, or no worker Metro knows, names nobody, after a short wait', async () => {
    const { askers, lines } = made();
    const at = Date.now();
    await askers.hook(pre(CONNECTOR_CALL, 'call_1', 'w9'), 'call_1', { signal });
    expect(Date.now() - at).toBeLessThan(1_000);
    askers.observe(started('w8'));
    await askers.hook(pre(CONNECTOR_CALL, 'call_2', 'w8'), 'call_2', { signal });
    expect(lines).toEqual([{ t: 'call', id: 'call_1', of: [] }, { t: 'call', id: 'call_2', of: [] }]);
  });

  test('a worker call waits for the worker to be known, then names the message that started it', async () => {
    const { askers, lines } = made(['m1'], 1_000);
    await askers.hook(pre('Agent', 'tool_w'), 'tool_w', { signal });
    const waiting = askers.hook(pre(CONNECTOR_CALL, 'call_1', 'w1'), 'call_1', { signal });
    askers.observe(started('w1', 'tool_w'));
    await waiting;
    expect(lines).toEqual([{ t: 'call', id: 'call_1', of: ['m1'] }]);
  });

  test('a worker that ends is reported once, for the next post, and other tools are not watched', async () => {
    const { askers, lines } = made(['m2']);
    await askers.hook(pre('Agent', 'tool_w'), 'tool_w', { signal });
    askers.observe(started('w1', 'tool_w'));
    expect(askers.observe(ended('w1'))).toEqual(['m2']);
    expect(askers.observe(ended('w7', 'tool_w'))).toEqual(['m2']);
    expect(askers.takeReported()).toEqual(['m2']);
    expect(askers.takeReported()).toEqual([]);
    expect(await askers.hook(pre('Bash', 'b1'), 'b1', { signal })).toEqual({});
    expect(await askers.hook({ hook_event_name: 'PostToolUse' } as never, 'x', { signal })).toEqual({});
    expect(lines).toEqual([]);
  });
});
