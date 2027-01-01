import { describe, expect, test } from 'bun:test';
import { withdrawTurn } from '../src/api/chat-turns.js';
import { fetchSharedChat, removeMessage } from '../src/api/chats.js';
import { HttpError, NotFoundError } from '../src/api/client.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

signedIn();

const HOST = 'box.agents.metro.box';
const GUEST_PAGE = { chat: { id: 'chatGUEST01', title: 'Plan' }, messages: [], people: [], ticket: 'view', viewer: 'guest', organization: 'Acme', agent: { id: 'agent000001', name: 'Ann', avatar: null, host: HOST } };

describe('taking back a message that waits', () => {
  test('the box is asked with the ticket, and only a clear yes counts', async () => {
    serve({ withdrawn: true });
    expect(await withdrawTurn(HOST, 'msg00000001', 'view.one')).toBe(true);
    expect(calls).toEqual([{ url: `https://${HOST}/api/chat/turns/msg00000001/withdraw`, method: 'POST', body: { ticket: 'view.one' } }]);
    for (const answer of [{ withdrawn: false }, { withdrawn: 'yes' }, {}]) {
      serve(answer);
      expect(await withdrawTurn(HOST, 'msg00000001', 'view.one')).toBe(false);
    }
  });

  test('metro.box removes it, and says so when it does not', async () => {
    serve({ removed: true });
    await removeMessage('chatMEMBER1', 'msg00000001');
    expect(calls.map((one) => [one.method, new URL(one.url).pathname])).toEqual([['DELETE', '/api/chats/chatMEMBER1/messages/msg00000001']]);
    serve({ error: 'The agent already started on this message.' }, 409);
    await expect(removeMessage('chatMEMBER1', 'msg00000001')).rejects.toBeInstanceOf(HttpError);
    serve({ error: 'no such message' }, 404);
    await expect(removeMessage('chatMEMBER1', 'msg00000001')).rejects.toBeInstanceOf(NotFoundError);
  });

  test('a guest removes it through the shared chat', async () => {
    serve(GUEST_PAGE);
    await fetchSharedChat('chatGUEST01', true);
    serve({ removed: true });
    await removeMessage('chatGUEST01', 'msg00000001');
    expect(calls.map((one) => [one.method, new URL(one.url).pathname])).toEqual([['DELETE', '/api/shared/chats/chatGUEST01/messages/msg00000001']]);
  });
});
