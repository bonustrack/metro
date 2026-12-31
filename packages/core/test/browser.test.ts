import { expect, test } from 'bun:test';
import { chatPartOf } from '../src/chat.js';
import { workerParts } from '../src/chat-worker.js';
import { browserCommand } from '../src/chat-tools.js';

test('the browser accepts just the parameters of one bounded action', () => {
  for (const command of [
    { action: 'open', url: 'https://example.com/' }, { action: 'snapshot' }, { action: 'screenshot' },
    { action: 'navigate', url: 'http://example.com/' }, { action: 'click', ref: 'e-3' }, { action: 'type', ref: 'e-2', text: 'Geneva' },
    { action: 'key', key: 'Enter' }, { action: 'wait', ms: 5000 }, { action: 'scroll', pixels: -4000 }, { action: 'back' }, { action: 'close' },
  ]) expect(browserCommand(command)).toEqual(command);
  for (const command of [
    null, {}, { action: 'evaluate' }, { action: 'open', url: 'file:///etc' }, { action: 'snapshot', chat: 'chat0000001' },
    { action: 'click', ref: '#form' }, { action: 'type', ref: '1', text: 'a'.repeat(4001) }, { action: 'key', key: 'F12' },
    { action: 'wait', ms: 0 }, { action: 'wait', ms: 0.5 }, { action: 'scroll', pixels: -4001 }, { action: 'close', stream: 'mine' },
  ]) expect(browserCommand(command)).toBeNull();
});

test('the chat keeps no browser arguments, page content or screenshot bytes in tool parts', () => {
  for (const name of ['browser', 'mcp__metro__browser']) {
    const part = { type: 'tool', id: 'tool1', name, ok: true };
    expect(chatPartOf({ ...part, input: 'typed value', result: 'page', now: 'private' })).toEqual({ ...part, input: '', result: null });
    const approval = { type: 'approval', id: 'abcde', tool: name, state: 'waiting' };
    expect(chatPartOf({ ...approval, input: 'typed value', reason: 'quoted value' })).toEqual({ ...approval, input: '' });
    expect(workerParts([
      { type: 'assistant', message: { content: [{ type: 'tool_use', name, id: part.id, input: { text: 'typed value' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: part.id, content: 'page' }] } },
    ])).toEqual([{ ...part, input: '', result: null }]);
  }
});
