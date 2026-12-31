import { describe, expect, test } from 'bun:test';
import type { LiveView } from '@metro-labs/client/api/chat-turns';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { browserAllowed, keptPost, keptView, liveAllowed, pendingPost, shouldReread } from '../src/lib/chat-live.ts';

const view = (extra: Partial<LiveView> = {}): LiveView => ({ seq: 1, alive: true, workers: [], post: null, ...extra });
const post = { id: 'post0000001', parts: [{ type: 'text' as const, text: 'Moved 42 rows.' }], done: true, state: 'done' as const, delivery: 'pending' as const, since: null };
const stored = (id: string): ChatMessage => ({ id, seq: 3, role: 'assistant', author: null, replyTo: null, answeredBy: null, at: 1, text: null, files: [], reply: { parts: [], state: 'done', error: null } });

describe('the live session of a chat on the page', () => {
  test('a saved post stays on the page until the chat read that holds it arrives, so it never blinks out', () => {
    const shown = keptPost(null, view({ post }));
    const saved = keptPost(shown, view({ seq: 2 }));
    expect(saved).toEqual(post);
    expect(pendingPost([], saved)).toEqual(post);
    expect(pendingPost([stored('post0000001')], saved)).toBeNull();
    const next = { ...post, id: 'post0000002' };
    expect(keptPost(saved, view({ seq: 3, post: next }))).toEqual(next);
  });

  test('a poll that changed nothing keeps the shown view, so the chat does not render again', () => {
    const shown = view({ seq: 4, workers: [{ id: 'w1', worker: 'agent1', steps: 2, now: 'Reads the file', since: 10 }] });
    expect(keptView(shown, view({ seq: 4, workers: [{ id: 'w1', worker: 'agent1', steps: 2, now: 'Reads the file', since: 10 }] }))).toBe(shown);
    const moved = view({ seq: 5 });
    expect(keptView(shown, moved)).toBe(moved);
    const ended = view({ seq: 4, alive: false });
    expect(keptView(shown, ended)).toBe(ended);
    const restarted = view({ seq: 4, workers: [{ id: 'w2', worker: 'agent2', steps: 1, now: 'Another session', since: 20 }] });
    expect(keptView(shown, restarted)).toBe(restarted);
    expect(keptView(null, shown)).toBe(shown);
  });

  test('is asked only of a live box new enough, and an unknown version never hides it', () => {
    const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.352', owner: null, ...extra });
    expect(liveAllowed(status({}))).toBe(true);
    expect(liveAllowed(status({ version: '0.1.0-beta.351' }))).toBe(false);
    expect(liveAllowed(status({ state: 'offline' }))).toBe(false);
    expect(liveAllowed(undefined)).toBe(false);
    expect(browserAllowed(status({ version: '0.1.0-beta.438' }))).toBe(false);
    expect(browserAllowed(status({ version: '0.1.0-beta.439' }))).toBe(true);
    expect(browserAllowed(status({ version: null }))).toBe(true);
    expect(browserAllowed(status({ state: 'offline', version: null }))).toBe(false);
  });

  test('a post shows live until the chat holds it, and the chat is read again once it is saved or the session ends', () => {
    expect(pendingPost([], post)).toEqual(post);
    expect(pendingPost([stored('post0000001')], post)).toBeNull();
    expect(pendingPost([], null)).toBeNull();
    expect(shouldReread(null, view({ post }))).toBe(false);
    expect(shouldReread(view({ post }), view({ seq: 2, post: { ...post, delivery: 'saved' } }))).toBe(true);
    expect(shouldReread(view({ post }), view({ seq: 2 }))).toBe(true);
    expect(shouldReread(view({ post }), view({ seq: 2, post }))).toBe(false);
    expect(shouldReread(view(), view({ seq: 2, alive: false }))).toBe(true);
    expect(shouldReread(view({ alive: false }), view({ seq: 2, alive: false }))).toBe(false);
  });
});
