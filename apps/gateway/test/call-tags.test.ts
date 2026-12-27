import { describe, expect, test } from 'bun:test';
import type { IncomingMessage } from 'node:http';
import { callTags } from '../src/call-tags.ts';
import type { Caller } from '../src/callers.ts';

const box: Caller = { agent: 'agent000001', user: null, owner: 'org_1', origin: 'box', token: null };
const key: Caller = { ...box, origin: 'key', token: 'tok00000001' };

const request = (headers: Record<string, string>): IncomingMessage => ({ headers }) as never;

describe('what a model call is recorded with', () => {
  test("a box's chat request gives its chat, its worker and the worker above; the chat header never goes on", () => {
    const req = request({ 'x-metro-chat': 'chat0000001', 'x-claude-code-agent-id': 'a03b6204f4db19114', 'x-claude-code-parent-agent-id': 'a7eadd6a13e2d0e75' });
    expect(callTags(req, box)).toEqual({ chat: 'chat0000001', worker: 'a03b6204f4db19114', parent: 'a7eadd6a13e2d0e75' });
    expect(req.headers['x-metro-chat']).toBeUndefined();
    expect(callTags(request({ 'x-metro-chat': 'chat0000001' }), box)).toEqual({ chat: 'chat0000001', worker: null, parent: null });
  });

  test('an access key names no chat, and a value that is not an id is dropped', () => {
    const req = request({ 'x-metro-chat': 'chat0000001', 'x-claude-code-agent-id': 'w1' });
    expect(callTags(req, key)).toEqual({ chat: null, worker: 'w1', parent: null });
    expect(req.headers['x-metro-chat']).toBeUndefined();
    expect(callTags(request({ 'x-metro-chat': '../etc', 'x-claude-code-agent-id': 'not an id', 'x-claude-code-parent-agent-id': '' }), box)).toEqual({ chat: null, worker: null, parent: null });
    expect(callTags(request({}), box)).toEqual({ chat: null, worker: null, parent: null });
  });

  test('a box request that names no chat, as a private one, keeps no worker either: its rows cannot be put together again', () => {
    expect(callTags(request({ 'x-claude-code-agent-id': 'a03b6204f4db19114', 'x-claude-code-parent-agent-id': 'a7eadd6a13e2d0e75' }), box)).toEqual({ chat: null, worker: null, parent: null });
  });
});
