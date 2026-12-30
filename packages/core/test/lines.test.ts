/**
 * Unit tests for `src/stations/lines.ts` — the `metro://` URI vocabulary.
 *
 * Covers the webhook builder, the generic `parse`/`station`
 * split, the account-scoped forms, `isLocal`, and malformed input.
 *
 * Pure in-process; no fs / network.
 */

import { describe, expect, test } from 'bun:test';
import { Line, asLine } from '../src/lines.ts';

describe('Line builders', () => {
  test('webhook', () => {
    expect(Line.webhook('gh-main')).toBe(asLine('metro://webhook/gh-main'));
  });
});

describe('a connector event line names the agent and the connector', () => {
  test('builds and parses the canonical form only', () => {
    const line = Line.connector('agent000001', 'conn0000001');
    expect(line as string).toBe('metro://connector/agent000001/conn0000001');
    expect(Line.parseConnector(line)).toEqual({ agentId: 'agent000001', connectorId: 'conn0000001' });
    expect(Line.isConnector(line)).toBe(true);
    for (const bad of ['metro://connector', 'metro://connector/', 'metro://connector/a', 'metro://connector/a/b/c', 'metro://connector//a/b', 'metro://connector/a/b/', 'metro://connectors/a/b', 'metro://whatsapp/a/b'])
      expect(Line.parseConnector(bad)).toBeNull();
    for (const mine of ['metro://connector', 'metro://connector/', 'metro://connector/a/b/c']) expect(Line.isConnector(mine)).toBe(true);
    for (const other of ['metro://connectors/a/b', 'metro://whatsapp/a/b', 'connector/a/b']) expect(Line.isConnector(other)).toBe(false);
  });
});

describe('Line.parse — generic station/path split', () => {
  test('single-segment path', () => {
    expect(Line.parse('metro://discord-bot/456')).toEqual({ station: 'discord-bot', path: ['456'] });
  });

  test('multi-segment path', () => {
    expect(Line.parse('metro://telegram-bot/-100/42')).toEqual({ station: 'telegram-bot', path: ['-100', '42'] });
  });

  test('collapses empty segments from doubled / and trailing slash', () => {
    expect(Line.parse('metro://discord-bot//456/')).toEqual({ station: 'discord-bot', path: ['456'] });
  });

  test('rejects non-metro prefix', () => {
    expect(Line.parse('https://discord-bot/456')).toBeNull();
    expect(Line.parse('discord-bot/456')).toBeNull();
  });

  test('rejects missing station (no slash after prefix)', () => {
    expect(Line.parse('metro://discord-bot')).toBeNull();
  });

  test('rejects empty station (leading slash)', () => {
    expect(Line.parse('metro:///456')).toBeNull();
  });

  test('rejects station with empty path (only slashes)', () => {
    expect(Line.parse('metro://discord-bot//')).toBeNull();
  });
});

describe('Line.station', () => {
  test('returns station for valid line', () => {
    expect(Line.station('metro://discord-bot/456')).toBe('discord-bot');
  });
  test('returns null for malformed line', () => {
    expect(Line.station('not-a-line')).toBeNull();
  });
});

describe('isLocal', () => {
  test('claude is local', () => {
    expect(Line.isLocal('metro://claude/org1/sess1')).toBe(true);
  });
  test('discord-bot/telegram-bot/webhook are not local', () => {
    expect(Line.isLocal('metro://discord-bot/456')).toBe(false);
    expect(Line.isLocal('metro://telegram-bot/123')).toBe(false);
    expect(Line.isLocal('metro://webhook/gh-main')).toBe(false);
  });
  test('malformed line is not local', () => {
    expect(Line.isLocal('garbage')).toBe(false);
  });
});

describe('account-scoped xmtp lines', () => {
  test('extra path segments are all preserved', () => {
    expect(Line.parse('metro://xmtp/tony/group/0xdef')).toEqual({
      station: 'xmtp',
      path: ['tony', 'group', '0xdef'],
    });
  });
});

describe('a connector chat line names the agent, the connector and the chat', () => {
  test('any chat id survives the round trip, and it is never an event line', () => {
    for (const chat of ['-100777', '12025550123@s.whatsapp.net', 'a/b c?d#e%2F', 'é😀']) {
      const line = Line.connectorChat('agent000001', 'conn0000001', chat);
      expect(Line.parseConnectorChat(line)).toEqual({ agentId: 'agent000001', connectorId: 'conn0000001', chat });
      expect(Line.parseConnector(line)).toBeNull();
      expect(Line.isConnector(line)).toBe(true);
    }
  });

  test('anything else is not one', () => {
    for (const bad of ['metro://connector/a/b', 'metro://connector/a/b/chat', 'metro://connector/a/b/chat/', 'metro://connector/a/b/chat/c/d', 'metro://connector//b/chat/c', 'metro://connector/a/b/chats/c', 'metro://connector/a/b/chat/%E0%A4%A', 'metro://whatsapp/a/b/chat/c'])
      expect(Line.parseConnectorChat(bad)).toBeNull();
  });
});
