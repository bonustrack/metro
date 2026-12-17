import { describe, expect, test } from 'bun:test';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { addedGuest, guestGate, guestInputs, GUESTS_MAX, sharedLink, sharedNote } from '../src/lib/shared-chat.ts';

describe('sharing a chat outside the organization', () => {
  test('a typed address is trimmed, lowercased and checked before it joins the list', () => {
    expect(addedGuest([], '  Gina@Outside.Example ')).toEqual([{ email: 'gina@outside.example', access: 'read' }]);
    for (const bad of ['', 'gina', 'gina@', '@outside.example', 'gina@outside', 'gi na@outside.example', 'a@b.c, d@e.f', `${'x'.repeat(250)}@a.io`]) expect(typeof addedGuest([], bad)).toBe('string');
    const one = [{ email: 'gina@outside.example', access: 'read' as const }];
    expect(addedGuest(one, 'GINA@outside.example')).toBe('gina@outside.example is already on the list.');
    const full = Array.from({ length: GUESTS_MAX }, (_, n) => ({ email: `g${String(n)}@outside.example`, access: 'read' as const }));
    expect(addedGuest(full, 'new@outside.example')).toBe(`A chat can have up to ${String(GUESTS_MAX)} guests.`);
  });

  test('a new guest only reads, and a saved guest keeps the access it had', () => {
    expect(guestInputs([{ id: 'g1', email: 'a@x.example', access: 'write' }, { id: 'g2', email: 'b@x.example', access: 'read' }])).toEqual([{ email: 'a@x.example', access: 'write' }, { email: 'b@x.example', access: 'read' }]);
  });

  test('the link is the one address guests and public readers share', () => {
    expect(sharedLink('aB3-_xYz9Qw')).toEndWith('/#/c/aB3-_xYz9Qw');
  });

  test('the line under a shared chat says why nobody writes there', () => {
    expect(sharedNote('public', 'read')).toContain('nobody can write');
    expect(sharedNote('public', 'write')).toContain('nobody can write');
    expect(sharedNote('guest', 'read')).toBe('You can read this chat. You were not given write access.');
    expect(sharedNote('guest', 'write')).toBe('You can read this chat. Its agent cannot take messages here yet.');
  });

  test('a guest writes only when the agent is live and new enough to let a guest in', () => {
    const live = (version: string | null): ServerStatus => ({ state: 'live', version, owner: null });
    expect(guestGate(undefined)).toEqual({ kind: 'wait' });
    expect(guestGate(live('0.1.0-beta.381'))).toEqual({ kind: 'open' });
    expect(guestGate(live('0.1.0-beta.400'))).toEqual({ kind: 'open' });
    expect(guestGate(live(null))).toEqual({ kind: 'open' });
    expect(guestGate(live('0.1.0-beta.380'))).toMatchObject({ kind: 'closed', why: expect.stringContaining('needs an update') as string });
    for (const state of ['offline', 'stopped', 'updating'] as const) expect(guestGate({ state, version: '0.1.0-beta.400', owner: null })).toMatchObject({ kind: 'closed', why: expect.stringContaining('cannot answer right now') as string });
  });
});
