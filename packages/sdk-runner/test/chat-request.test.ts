import { describe, expect, test } from 'bun:test';
import { requestContent, requestOf } from '../src/chat-request.ts';

const ALICE = { name: 'Alice', email: 'alice@example.com' };

describe('the turn line metro chat reads', () => {
  test('one message reads exactly as before', () => {
    const request = requestOf({ t: 'turn', prompt: 'Hello', from: ALICE, resume: 'abc', effort: 'max' });
    expect(request).toEqual({ messages: [{ prompt: 'Hello', from: ALICE, files: [], missing: [] }], resume: 'abc', effort: 'max' });
    expect(request === null ? null : requestContent(request)).toBe('<chat-message from="Alice" email="alice@example.com" verified="true">\nHello\n</chat-message>');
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
