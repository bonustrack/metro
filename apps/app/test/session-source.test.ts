import { describe, expect, test } from 'bun:test';
import { HttpError } from '@metro-labs/client/api/client';
import type { TranscriptEntry } from '@metro-labs/client/api/claude';
import { sourceOf } from '../src/lib/session-source.ts';
import { withNewest } from '../src/lib/transcript-merge.ts';

const entry = (uuid: string): TranscriptEntry => ({ uuid, at: null, role: 'user', blocks: [{ kind: 'text', text: uuid }] });

describe('where an agent session is read from', () => {
  test('Metro when the agent saves there, the box when it does not or when Metro cannot answer, nothing for a member', () => {
    expect(sourceOf(null, { data: undefined, error: null })).toBe('box');
    expect(sourceOf('agent000001', { data: undefined, error: null })).toBe('pending');
    expect(sourceOf('agent000001', { data: { saving: true, sessions: [] }, error: null })).toBe('metro');
    expect(sourceOf('agent000001', { data: { saving: false, sessions: [] }, error: null })).toBe('box');
    expect(sourceOf('agent000001', { data: undefined, error: new HttpError('Only an admin…', 403) })).toBe('admins');
    expect(sourceOf('agent000001', { data: undefined, error: new HttpError('api.metro.box is down', 503) })).toBe('box');
    expect(sourceOf('agent000001', { data: undefined, error: new Error('network') })).toBe('box');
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
