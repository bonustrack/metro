import { describe, expect, test } from 'bun:test';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { routeSelection } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { pageKey } from '../src/lib/page-key.ts';

configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });

const ORG = '#/org_01JABCDEFGH';
const AGENT = 'aB3-_xYz9Qw';

const differ = (a: Selection, b: Selection, narrow = false): void => {
  expect(pageKey(a, narrow)).not.toBe(pageKey(b, narrow));
};

describe('a new page starts at the top', () => {
  test('another kind, another id, a tab or a folder is a new page', () => {
    differ({ kind: 'home', project: AGENT }, { kind: 'chats', project: AGENT });
    differ({ kind: 'home', project: AGENT }, { kind: 'home', project: 'other00001' });
    differ({ kind: 'org-skill', id: 'one' }, { kind: 'org-skill', id: 'two' });
    differ({ kind: 'machine', id: AGENT }, { kind: 'machine', id: AGENT, tab: 'files' });
    differ({ kind: 'machine', id: AGENT, tab: 'files', path: 'a' }, { kind: 'machine', id: AGENT, tab: 'files', path: 'a/b' });
    differ({ kind: 'org-connector', id: 'one' }, { kind: 'org-connector', id: 'one', tab: 'settings' });
    differ({ kind: 'org-memory-store', id: 'one', file: null }, { kind: 'org-memory-store', id: 'one', file: 'notes.md' });
  });

  test('the same page gives the same key, whatever the order of its fields or its query string', () => {
    expect(pageKey({ kind: 'org-connector', id: 'one', tab: 'agents' }, false)).toBe(pageKey({ tab: 'agents', id: 'one', kind: 'org-connector' }, false));
    const folder = `${ORG}/machines/${AGENT}/files/a`;
    expect(pageKey(routeSelection(`${folder}?sort=size`), false)).toBe(pageKey(routeSelection(folder), false));
    expect(routeSelection(`${folder}?sort=size`)).toEqual({ kind: 'machine', id: AGENT, tab: 'files', path: 'a' });
  });

  test('a chat and a worker page place themselves, at the newest message or where the reader left', () => {
    expect(pageKey({ kind: 'chat', id: AGENT }, false)).toBeNull();
    expect(pageKey({ kind: 'chat', id: AGENT, worker: 'w1' }, true)).toBeNull();
    expect(pageKey({ kind: 'shared-chat', id: AGENT }, false)).toBeNull();
    expect(pageKey({ kind: 'chat-new' }, false)).not.toBeNull();
  });

  test('a detail of Right now opens beside its timeline on a wide screen, and as its own page on a narrow one', () => {
    const timeline: Selection = { kind: 'run', project: AGENT };
    const event: Selection = { kind: 'run', project: AGENT, view: 'event', id: 'e04bd134128bfb68' };
    expect(pageKey(event, false)).toBe(pageKey(timeline, false));
    differ(event, timeline, true);
    differ(timeline, { kind: 'run', project: 'other00001' });
  });
});
