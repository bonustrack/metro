import { describe, expect, test } from 'bun:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ChatAskers, type CallLine } from '../src/chat-askers.ts';

const CALL = 'mcp__metro__tool_call';
const ids = { uuid: 'u', session_id: 's' };
const signal = new AbortController().signal;
const started = (task: string, tool?: string, type = 'local_agent'): SDKMessage => ({ type: 'system', subtype: 'task_started', task_type: type, task_id: task, ...(tool === undefined ? {} : { tool_use_id: tool }), description: 'd', ...ids }) as never;
const ended = (task: string, tool?: string): SDKMessage => ({ type: 'system', subtype: 'task_notification', task_id: task, ...(tool === undefined ? {} : { tool_use_id: tool }), status: 'completed', output_file: '', summary: 's', ...ids }) as never;
const pre = (tool: string, id: string, agent?: string) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {}, tool_use_id: id, session_id: 's', transcript_path: '', cwd: '', ...(agent === undefined ? {} : { agent_id: agent }) }) as never;

function made(main: { now: string[] } = { now: ['m1'] }, waitMs = 40): { askers: ChatAskers; lines: CallLine[] } {
  const lines: CallLine[] = [];
  const askers = new ChatAskers(() => main.now, (line) => { lines.push(line); }, waitMs);
  return { askers, lines };
}

const call = async (askers: ChatAskers, tool: string, id: string, agent?: string): Promise<void> => {
  await askers.hook(pre(tool, id, agent), id, { signal });
};

describe('who a chat call works for', () => {
  test('every metro tool, connector or channel, gets a line naming its message; other tools get none', async () => {
    const { askers, lines } = made();
    await call(askers, CALL, 'c1');
    await call(askers, 'mcp__metro__send', 'c2');
    await call(askers, 'Read', 'c3');
    await call(askers, 'mcp__chat__share_file', 'c4');
    expect(lines).toEqual([{ t: 'call', id: 'c1', of: ['m1'] }, { t: 'call', id: 'c2', of: ['m1'] }]);
  });

  test('a worker Metro never saw start names nobody, after a short wait', async () => {
    const { askers, lines } = made();
    const at = Date.now();
    await call(askers, CALL, 'call_1', 'w9');
    expect(Date.now() - at).toBeLessThan(1_000);
    askers.observe(started('w8'));
    await call(askers, CALL, 'call_2', 'w8');
    expect(lines).toEqual([{ t: 'call', id: 'call_1', of: [] }, { t: 'call', id: 'call_2', of: [] }]);
  });

  test('a worker call waits for the worker to be known, then names the message that started it', async () => {
    const { askers, lines } = made({ now: ['m1'] }, 1_000);
    await call(askers, 'Agent', 'tool_w');
    const waiting = call(askers, CALL, 'call_1', 'w1');
    askers.observe(started('w1', 'tool_w'));
    await waiting;
    expect(lines).toEqual([{ t: 'call', id: 'call_1', of: ['m1'] }]);
  });

  test('a worker that runs for hours keeps its person, however many commands the workers ran since', async () => {
    const { askers, lines } = made();
    await call(askers, 'Agent', 'tool_w');
    askers.observe(started('w1', 'tool_w'));
    await call(askers, 'Bash', 'tool_main');
    askers.observe(started('s_main', 'tool_main', 'local_bash'));
    for (let i = 0; i < 2_100; i += 1) {
      await call(askers, 'Bash', `tool_${String(i)}`, 'w1');
      askers.observe(started(`s${String(i)}`, `tool_${String(i)}`, 'local_bash'));
    }
    await call(askers, CALL, 'call_1', 'w1');
    expect(lines).toEqual([{ t: 'call', id: 'call_1', of: ['m1'] }]);
    expect(askers.observe(ended('s_main', 'tool_main'))).toEqual(['m1']);
    expect(askers.observe(ended('w1', 'tool_w'))).toEqual(['m1']);
  }, 20_000);

  test('only a worker the main thread started reports to a post; a worker inside a worker never does', async () => {
    const main = { now: ['mA'] };
    const { askers } = made(main);
    await call(askers, 'Agent', 'tool_a');
    askers.observe(started('wA', 'tool_a'));
    await call(askers, 'Agent', 'tool_inner', 'wA');
    askers.observe(started('wInner', 'tool_inner'));
    expect(askers.observe(ended('wInner', 'tool_inner'))).toEqual([]);
    main.now = ['mB'];
    await call(askers, 'Agent', 'tool_b');
    askers.observe(started('wB', 'tool_b'));
    expect(askers.observe(ended('wB', 'tool_b'))).toEqual(['mB']);
    expect(askers.takeReported()).toEqual(['mB']);
    expect(askers.observe(ended('wA', 'tool_a'))).toEqual(['mA']);
    expect(askers.takeReported()).toEqual(['mA']);
    expect(askers.takeReported()).toEqual([]);
  });

  test('a worker resumed with SendMessage belongs to the message that resumed it, never to nobody', async () => {
    const main = { now: ['mA'] };
    const { askers, lines } = made(main);
    await call(askers, 'Agent', 'tool_a');
    askers.observe(started('wA', 'tool_a'));
    askers.observe(ended('wA', 'tool_a'));
    main.now = ['mB'];
    await call(askers, 'SendMessage', 'tool_resume');
    askers.observe(started('wA', 'tool_resume'));
    await call(askers, CALL, 'call_resumed', 'wA');
    askers.observe(started('wA', 'tool_unknown'));
    await call(askers, CALL, 'call_again', 'wA');
    expect(lines).toEqual([{ t: 'call', id: 'call_resumed', of: ['mB'] }, { t: 'call', id: 'call_again', of: ['mB'] }]);
    expect(askers.observe(ended('wA', 'tool_resume'))).toEqual(['mB']);
  });

  test('other events and hooks are ignored', async () => {
    const { askers, lines } = made();
    expect(await askers.hook({ hook_event_name: 'PostToolUse' } as never, 'x', { signal })).toEqual({});
    expect(askers.observe(ended('nobody'))).toEqual([]);
    expect(lines).toEqual([]);
  });
});
