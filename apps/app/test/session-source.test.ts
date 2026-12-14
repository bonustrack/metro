import { describe, expect, test } from 'bun:test';
import { HttpError } from '@metro-labs/client/api/client';
import type { TranscriptEntry } from '@metro-labs/client/api/claude';
import { conversationCount, sessionTarget, sourceOf } from '../src/lib/session-source.ts';
import { withNewest } from '../src/lib/transcript-merge.ts';

const entry = (uuid: string): TranscriptEntry => ({ uuid, at: null, role: 'user', blocks: [{ kind: 'text', text: uuid }] });

describe('where an agent session is read from', () => {
  test('Metro only: Metro when the agent saves there, a sentence when it does not, nothing without an agent, never the box', () => {
    expect(sourceOf(null, { data: undefined, error: null })).toBe('none');
    expect(sourceOf(null, { data: { saving: true, sessions: [] }, error: null })).toBe('none');
    expect(sourceOf('agent000001', { data: undefined, error: null })).toBe('pending');
    expect(sourceOf('agent000001', { data: { saving: true, sessions: [] }, error: null })).toBe('metro');
    expect(sourceOf('agent000001', { data: { saving: false, sessions: [] }, error: null })).toBe('off');
    expect(sourceOf('agent000001', { data: undefined, error: new HttpError('Only an admin…', 403) })).toBe('admins');
    expect(sourceOf('agent000001', { data: undefined, error: new HttpError('api.metro.box is down', 503) })).toBe('failed');
    expect(sourceOf('agent000001', { data: undefined, error: new Error('network') })).toBe('failed');
  });

  test('a conversation link names the session, and the list link names none', () => {
    expect(sessionTarget('emma', 'abc12345-0000')).toEqual({ kind: 'sessions', project: 'emma', claudeProject: 'metro', id: 'abc12345-0000' });
    expect(sessionTarget('emma', null)).toEqual({ kind: 'sessions', project: 'emma', claudeProject: null, id: null });
  });

  test('the setup counts conversations only from an agent that saves in Metro', () => {
    expect(conversationCount({ saving: true, sessions: [{ id: 'a', title: '', lastAt: null, bytes: 1 }] })).toBe(1);
    expect(conversationCount({ saving: false, sessions: [] })).toBeUndefined();
    expect(conversationCount(null)).toBeUndefined();
    expect(conversationCount(undefined)).toBeUndefined();
  });
});

describe('adding the newest page to what is shown', () => {
  test('only what follows the last shown turn is added, and nothing twice', () => {
    const shown = [entry('a'), entry('b')];
    expect(withNewest(shown, [entry('a'), entry('b')])).toBe(shown);
    expect(withNewest(shown, [entry('b'), entry('c'), entry('d')]).map((e) => e.uuid)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('a page that no longer holds the last shown turn adds only turns not shown yet', () => {
    expect(withNewest([entry('a'), entry('b')], [entry('x'), entry('b0'), entry('a')]).map((e) => e.uuid)).toEqual(['a', 'b', 'x', 'b0']);
    expect(withNewest([], [entry('a')]).map((e) => e.uuid)).toEqual(['a']);
  });
});
