import { describe, expect, test } from 'bun:test';
import { toChat, toChatMessage } from '../src/api/chats.js';
import { toTurnView } from '../src/api/chat-turns.js';

describe('reading the chat answers', () => {
  test('a chat and its messages are read with safe defaults', () => {
    expect(toChat({ id: 'c1', agent: 'a1', title: 'T', shared: 'weird', members: ['u1', 2], pinned: 'yes' })).toMatchObject({ id: 'c1', shared: 'private', members: ['u1'], pinned: false, manage: false });
    expect(toChatMessage({ id: 'm1', role: 'user', text: 'hi', author: 'u1' })).toMatchObject({ role: 'user', text: 'hi', reply: null });
    expect(toChatMessage({ id: 'm1', role: 'user', text: 'hi', model: { id: 'gpt-6.3-astra', name: ' GPT-6.3-Astra ' } }).model).toEqual({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' });
    const none = [{ id: 'm1', role: 'user', text: 'hi' }, { id: 'm2', role: 'assistant', model: { id: 'x', name: 'x' } }, { id: 'm3', role: 'user', text: 'hi', model: 'GPT-6.3-Astra' }];
    expect(none.map((one) => toChatMessage(one).model)).toEqual([null, null, null]);
    expect(toChat({ id: 'c1' })).toMatchObject({ public: false, access: 'write', readers: [], guests: [], share: false });
    expect(toChat({ id: 'c1' })).toMatchObject({ orgAccess: 'write', roles: [], roleSharing: false });
    expect(toChat({ id: 'c1', orgAccess: 'read', roles: [{ id: 'r1', name: 'Sales', access: 'read' }, { id: 'r2' }, 'r3'] })).toMatchObject({ orgAccess: 'read', roleSharing: true, roles: [{ id: 'r1', name: 'Sales', access: 'read' }] });
    expect(toChat({ id: 'c1', public: 'yes', access: 'admin', readers: ['u1', 2], guests: [{ id: 'g1', email: 'g@x.example', access: 'read' }, { id: 'g2' }, 'g3'], share: 1 })).toMatchObject({ public: false, access: 'write', readers: ['u1'], share: false });
    expect(toChat({ id: 'c1', public: true, access: 'read', share: true, guests: [{ id: 'g1', email: 'g@x.example', access: 'read' }] })).toMatchObject({ public: true, access: 'read', share: true, guests: [{ id: 'g1', email: 'g@x.example', access: 'read' }] });
    expect(toChat({ id: 'c1', activity: 'working' }).activity).toBe('working');
    expect(toChat({ id: 'c1', activity: 'unread' }).activity).toBe('unread');
    for (const activity of [undefined, null, 'busy', 1]) expect(toChat({ id: 'c1', activity }).activity).toBeNull();
    expect(toChatMessage({ id: 'm2', role: 'assistant', reply: { parts: [{ type: 'bad' }], state: 'done' } }).reply).toEqual({ parts: [], state: 'error', error: 'This reply could not be read.' });
  });

  test('a turn view drops events and parts it does not know', () => {
    const view = toTurnView({ seq: 3, delivery: 'saved', done: true, state: 'done', events: [{ t: 'delta', n: 0, d: 'x' }, { t: 'script' }], parts: [{ type: 'text', text: 'a' }, { type: 'iframe' }] });
    expect(view).toEqual({ seq: 3, delivery: 'saved', done: true, state: 'done', error: null, events: [{ t: 'delta', n: 0, d: 'x' }], parts: [{ type: 'text', text: 'a' }], answers: null, queued: null });
    expect(() => toTurnView({ events: [] })).toThrow();
  });

  test('a person message names the reply that answered it, and a reply never carries one', () => {
    expect(toChatMessage({ id: 'm1', role: 'user', text: 'hi', answeredBy: 'r1' }).answeredBy).toBe('r1');
    for (const answeredBy of [undefined, null, '', 7]) expect(toChatMessage({ id: 'm1', role: 'user', text: 'hi', answeredBy }).answeredBy).toBeNull();
    expect(toChatMessage({ id: 'r1', role: 'assistant', replyTo: 'm1', answeredBy: 'r2', reply: { parts: [], state: 'done' } }).answeredBy).toBeNull();
  });

  test('a turn view of a box with a queue says what it answers and what waits; an older box says neither', () => {
    const running = toTurnView({ seq: 2, delivery: 'pending', done: false, events: [], answers: ['m2', 'm3', 4], queued: ['m4'] });
    expect(running).toMatchObject({ answers: ['m2', 'm3'], queued: ['m4'] });
    const waiting = toTurnView({ seq: 0, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: [], queued: ['m4', 'm5'] });
    expect(waiting).toMatchObject({ answers: [], queued: ['m4', 'm5'], parts: null, done: false });
    expect(toTurnView({ seq: 1, events: [], answers: 'm1', queued: null })).toMatchObject({ answers: null, queued: null });
  });
});
