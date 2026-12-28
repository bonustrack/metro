import { expect, test } from 'bun:test';
import type { HookInput } from '@anthropic-ai/claude-agent-sdk';
import { ownWorkersOnly } from '../src/own-workers.ts';

const signal = AbortSignal.timeout(5_000);

function session() {
  const hook = ownWorkersOnly().hooks[0];
  if (hook === undefined) throw new Error('no hook');
  const call = (tool_name: string, tool_input: unknown) => hook({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '' } as HookInput, 't', { signal });
  return { call, sends: async (to: unknown) => JSON.stringify(await call('SendMessage', { to, message: 'hi' })) === '{}' };
}

test('a session writes to its own workers and to its main thread', async () => {
  const { call, sends } = session();
  expect(await sends('a334849cfb291cf99')).toBe(true);
  expect(await sends('main')).toBe(true);
  expect(await sends('helper')).toBe(false);
  expect(await call('Agent', { name: 'helper', prompt: 'p' })).toEqual({});
  expect(await sends('helper')).toBe(true);
});

test('a session never writes to another session, whatever way it names it', async () => {
  const { sends } = session();
  for (const to of ['agent-b0', 'uds:/tmp/cc-socks/42.sock', '/tmp/cc-socks/42.sock', 'bridge:session_1', 'sid:1', '2e2f9ac4-1111-4222-8333-444455556666', '*', '', undefined, 7]) expect(await sends(to)).toBe(false);
});

test('a worker name of one session means nothing in another', async () => {
  const [one, two] = [session(), session()];
  await one.call('Agent', { name: 'helper' });
  expect(await two.sends('helper')).toBe(false);
});
