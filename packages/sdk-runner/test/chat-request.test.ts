import { describe, expect, test } from 'bun:test';
import { requestContent, requestOf, turnOf } from '../src/chat-request.ts';

const ALICE = { name: 'Alice', email: 'alice@example.com' };

describe('the turn line metro chat reads', () => {
  test('one message reads exactly as before', () => {
    const request = requestOf({ t: 'turn', prompt: 'Hello', from: ALICE, resume: 'abc', effort: 'max' });
    expect(request).toEqual({ id: null, chat: null, messages: [{ prompt: 'Hello', from: ALICE, files: [], missing: [] }], resume: 'abc', effort: 'max', model: null });
    expect(requestOf({ t: 'turn', id: 'msg00000001', prompt: 'Hello' })?.id).toBe('msg00000001');
    expect(requestOf({ t: 'turn', id: '../x', prompt: 'Hello' })?.id).toBeNull();
    expect(turnOf({ t: 'turn', prompt: 'Hello' })).toBeNull();
    expect(turnOf({ t: 'turn', id: 'msg00000002', prompt: 'Hi' })).toMatchObject({ id: 'msg00000002' });
    expect(request === null ? null : requestContent(request)).toBe('<chat-message from="Alice" email="alice@example.com" verified="true">\nHello\n</chat-message>');
  });

  test('the chat the session answers is read only when it is a plain id', () => {
    expect(requestOf({ t: 'turn', prompt: 'Hi', chat: 'chat0000001' })?.chat).toBe('chat0000001');
    for (const chat of ['../x', 'chat0000001\nx-evil: 1', 'short', 7, null]) expect(requestOf({ t: 'turn', prompt: 'Hi', chat })?.chat).toBeNull();
  });

  test('a model picked for the chat is read only when it names an account id and a plain model id', () => {
    const pick = { connection: 'connAAAAAAA', model: 'openai/gpt-5.2:nitro' };
    expect(requestOf({ t: 'turn', prompt: 'Hi', model: pick })?.model).toEqual(pick);
    for (const model of [{ connection: 'short', model: 'm' }, { connection: 'connAAAAAAA', model: 'two words' }, { connection: 'connAAAAAAA', model: 'a\nx-evil: 1' }, { connection: 'connAAAAAAA', model: '' }, 'connAAAAAAA/m', null])
      expect(requestOf({ t: 'turn', prompt: 'Hi', model })?.model).toBeNull();
  });

  test('messages sent while the agent answered reach it as one message, each with its own author and files, in order', () => {
    const request = requestOf({
      t: 'turn',
      messages: [
        { prompt: 'From Bob', from: { name: 'Bob', email: 'bob@example.com', admin: true } },
        { prompt: '', from: { name: 'Alice', email: null }, missing: [{ name: 'a.pdf', type: 'application/pdf', size: 10 }] },
        { prompt: '  ', from: ALICE },
      ],
      resume: null,
    });
    expect(request?.messages).toHaveLength(2);
    expect(request === null ? null : requestContent(request)).toBe(
      '<chat-message from="Bob" email="bob@example.com" role="admin" verified="true">\nFrom Bob\n</chat-message>\n\n<chat-message from="Alice" verified="true">\n[file not received: "a.pdf" (application/pdf, 10 bytes)]\n</chat-message>',
    );
  });

  test('a line with nothing to answer is refused', () => {
    expect(requestOf({ t: 'turn', messages: [] })).toBeNull();
    expect(requestOf({ t: 'turn', messages: [{ prompt: ' ' }] })).toBeNull();
    expect(requestOf({ t: 'turn', prompt: ' ' })).toBeNull();
    expect(requestOf({ t: 'stop' })).toBeNull();
    expect(requestOf(null)).toBeNull();
  });
});
