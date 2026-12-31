import { describe, expect, test } from 'bun:test';
import { eventInScope } from '../src/agents/scope.ts';

const ONE = new Set(['agent000001']);
const TWO = new Set(['agent000002']);
const OWN = ['metro://agent/agent000001', 'metro://connector/agent000001/conn0000001', 'metro://connector/agent000001/conn0000001/chat/-100777'];

describe('eventInScope', () => {
  test('a line of an agent reaches that agent and nobody else', () => {
    for (const line of OWN) {
      expect([line, eventInScope(ONE, line)]).toEqual([line, true]);
      expect([line, eventInScope(TWO, line)]).toEqual([line, false]);
      expect([line, eventInScope(new Set(), line)]).toEqual([line, false]);
    }
  });

  test('any other line reaches nobody: a removed channel, a local line, a longer or unreadable one', () => {
    for (const line of ['metro://xmtp/x1/conv', 'metro://telegram-bot/agent000001/-100777', 'metro://webhook/agent000001', 'metro://claude/org/session', 'metro://metro', 'metro://user', 'metro://agent', 'metro://agent/agent000001/more', 'metro://connector/agent000001', 'metro://connector/agent000001/conn0000001/more', 'metro://connector//agent000001/conn0000001', 'not-a-line', ''])
      expect([line, eventInScope(ONE, line)]).toEqual([line, false]);
  });
});
