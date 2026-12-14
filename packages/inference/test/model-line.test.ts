import { describe, expect, test } from 'bun:test';
import { namedFor } from '../src/model-line.ts';

const LINE = 'You are powered by the model codex:gpt-6.3-astra.';

describe('the model a session is told it runs on', () => {
  test('is the one that answers: only the line Claude Code writes about its model changes, in a text or in blocks', () => {
    const text = `Rules about codex:gpt-6.3-astra stay.\n${LINE} Assistant knowledge cutoff is unknown.\nMore.`;
    const sent = { model: 'codex:gpt-6.3-astra', system: text, messages: [{ role: 'user', content: LINE }] };
    const named = namedFor(sent, 'codex:gpt-6.3-astra', 'routeway:glm-5.3-flash-uncensored');
    expect(named.system).toBe('Rules about codex:gpt-6.3-astra stay.\nYou are powered by the model routeway:glm-5.3-flash-uncensored. Assistant knowledge cutoff is unknown.\nMore.');
    expect(named.messages).toBe(sent.messages);
    const blocks = { system: [{ type: 'text', text: 'metro rules' }, { type: 'text', text: 'You are powered by the model named Metro. The exact model ID is metro.', cache_control: { type: 'ephemeral' } }] };
    const renamed = namedFor(blocks, 'metro', 'anthropic:claude-sonnet-5-5');
    expect(renamed.system).toEqual([{ type: 'text', text: 'metro rules' }, { type: 'text', text: 'You are powered by the model named Metro. The exact model ID is anthropic:claude-sonnet-5-5.', cache_control: { type: 'ephemeral' } }]);
    expect((renamed.system as unknown[])[0]).toBe(blocks.system[0]);
  });

  test('nothing changes, and the same object comes back, when the model that answers is the one asked or the line is not there', () => {
    const sent = { system: LINE };
    expect(namedFor(sent, 'codex:gpt-6.3-astra', 'codex:gpt-6.3-astra')).toBe(sent);
    expect(namedFor(sent, '', 'x')).toBe(sent);
    expect(namedFor(sent, 'claude-haiku-4-5', 'x')).toBe(sent);
    const none = { system: [{ type: 'text', text: 'no line here' }], messages: [] };
    expect(namedFor(none, 'codex:gpt-6.3-astra', 'x')).toBe(none);
    const bare = { messages: [] };
    expect(namedFor(bare, 'a', 'b')).toBe(bare);
  });
});
