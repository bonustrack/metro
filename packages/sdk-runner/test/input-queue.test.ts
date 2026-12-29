import { afterEach, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRunnerActivity } from '@metro-labs/core/runner-activity';
import { Activity } from '../src/activity.ts';
import { Inbox } from '../src/inbox.ts';
import { SessionWatch } from '../src/session-watch.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const finish = (watch: SessionWatch): void => watch.observe({ type: 'result', user_message_uuids: [] });

function activity(): { activity: Activity; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-input-test-'));
  dirs.push(dir);
  const path = join(dir, 'activity.json');
  return { activity: new Activity(path), path };
}

describe('bounded fair input scheduling', () => {
  test('chat and note lanes each make progress during bursts without priority now', async () => {
    const inbox = new Inbox();
    for (const text of ['chat1', 'chat2', 'chat3']) inbox.push('chat', text);
    for (const text of ['note1', 'note2']) inbox.push('note', text, 'now');
    const read = inbox[Symbol.asyncIterator]();
    const seen: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const message = (await read.next()).value;
      expect(message?.priority).toBeUndefined();
      seen.push(String(message?.message.content));
    }
    expect(seen).toEqual(['chat1', 'note1', 'chat2', 'note2', 'chat3']);
    inbox.close();
  });

  test('queue overflow refuses new work without dropping accepted durable input', () => {
    const inbox = new Inbox();
    for (let i = 0; i < 100; i += 1) inbox.push('chat', `chat${i}`);
    expect(() => inbox.push('chat', 'overflow')).toThrow('queue is full');
    expect(inbox.unanswered()).toHaveLength(100);
    for (let i = 0; i < 16; i += 1) inbox.push('note', 'status');
    expect(() => inbox.push('note', 'overflow')).toThrow('queue is full');
    expect(inbox.pending).toBe(116);
    expect(() => new Inbox().push('note', 'x'.repeat(256 * 1024 + 1))).toThrow('queue is full');
    inbox.close();
    expect(() => inbox.push('chat', 'late')).toThrow('closed');
  });

  test('the shared byte bound counts UTF-8 and releases capacity when input leaves', async () => {
    const inbox = new Inbox();
    const text = 'é'.repeat(128 * 1024);
    for (let i = 0; i < 16; i += 1) inbox.push('chat', text);
    expect(() => inbox.push('note', 'overflow')).toThrow('queue is full');
    await inbox[Symbol.asyncIterator]().next();
    expect(() => inbox.push('note', 'fits')).not.toThrow();
    inbox.close();
  });

  test('a write or slow compaction cannot be interrupted by queued input', async () => {
    const watch = new SessionWatch(() => false);
    const inbox = new Inbox(undefined, { ready: () => watch.safe, dispatch: () => { watch.dispatched(); } });
    watch.observe({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'send', name: 'mcp__metro__send' }] } });
    inbox.push('note', 'hello');
    let dispatched = false;
    const next = inbox[Symbol.asyncIterator]().next().then((message) => { dispatched = true; return message; });
    await Bun.sleep(30);
    expect(dispatched).toBe(false);
    watch.observe({ type: 'system', subtype: 'status', status: 'compacting' });
    finish(watch);
    inbox.notify();
    await Bun.sleep(30);
    expect(dispatched).toBe(false);
    watch.observe({ type: 'system', subtype: 'compact_boundary' });
    inbox.notify();
    expect((await next).value?.priority).toBeUndefined();
    inbox.close();
  });

  test('a delayed result or worker event never opens an active main turn once authoritative state is present', () => {
    const watch = new SessionWatch(() => false);
    watch.observe({ type: 'system', subtype: 'session_state_changed', state: 'running' });
    watch.observe({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'send', name: 'mcp__metro__send' }] } });
    finish(watch);
    watch.observe({ type: 'result', parent_tool_use_id: 'worker' });
    watch.observe({ type: 'system', subtype: 'session_state_changed', state: 'idle', parent_tool_use_id: 'worker' });
    expect(watch.safe).toBe(false);
    expect(watch.writing).toBe(true);
    watch.observe({ type: 'system', subtype: 'session_state_changed', state: 'idle' });
    expect(watch.safe).toBe(true);
  });
});

test('input lifecycle reports real correlated timestamps and queue age without content', async () => {
  const { activity: status, path } = activity();
  const inbox = new Inbox(undefined, {
    input: (input) => { status.input(input); },
    queue: (count, oldest) => { status.pending(count, oldest); },
  });
  const id = inbox.push('chat', 'PRIVATE prompt');
  const accepted = status.snapshot().inputs?.find((input) => input.id === id);
  expect(accepted).toMatchObject({ state: 'accepted', consumedAt: null, firstOutputAt: null, completedAt: null });
  expect(status.snapshot().queueOldestAt).toBe(accepted?.acceptedAt);
  const message = (await inbox[Symbol.asyncIterator]().next()).value;
  expect(message?.uuid).toBe(id);
  expect(status.snapshot().inputs?.[0]?.dispatchedAt).toBeNumber();
  inbox.started([id]);
  inbox.output();
  const output = status.snapshot().inputs?.[0];
  expect(output?.state).toBe('output');
  expect(output?.consumedAt).toBeNumber();
  expect(output?.firstOutputAt).toBeNumber();
  inbox.finished([randomUUID()]);
  expect(status.snapshot().inputs?.[0]?.state).toBe('output');
  inbox.finished([id]);
  expect(status.snapshot().inputs?.[0]).toMatchObject({ state: 'completed', completedAt: expect.any(Number) });
  const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
  expect(parseRunnerActivity(stored)?.inputs).toEqual(status.snapshot().inputs);
  expect(readFileSync(path, 'utf8')).not.toContain('PRIVATE');
  inbox.close();
});
