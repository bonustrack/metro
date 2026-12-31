import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount, storeAccount } from '@metro-labs/client/auth/account';
import { configurePlatform, memoryKeyValue, readItem, writeItem } from '@metro-labs/client/platform';
import { routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { forgetLastScreen, keepLastScreen, leavesReopened, takeLaunchScreens } from '../src/lib/last-screen.ts';

const KEY = 'metro.last-screen';
const ORG = 'org_01STAGELABS0';
const OTHER_ORG = 'org_01SNAPSHOT00';
const ID = 'chat0000001';
const AGENT = 'agent000001';

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (user: string, organization: string | null): string => `${b64({ alg: 'RS256' })}.${b64({ sub: user, sid: `session_${user}`, org_id: organization, role: 'admin', exp: 4_102_444_800 })}.sig`;

function signIn(user = 'user_1', organization: string | null = ORG, organizationSlug: string | null = 'stage-labs'): void {
  storeAccount({ accessToken: token(user, organization), refreshToken: 'rt', organization, organizationName: null, organizationSlug, role: 'admin', user: { id: user, email: null, name: null, picture: null } });
}

const CHAT: Selection = { kind: 'chat', id: ID };
const stored = (over: Record<string, unknown>): string => JSON.stringify({ user: 'user_1', organization: ORG, path: `#/chat/${ID}`, ...over });

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  takeLaunchScreens('#/');
  signIn();
});

afterEach(() => {
  clearAccount();
});

describe('the phone app reopens on the screen it was left on', () => {
  const SCREENS: [Selection, Selection[]][] = [
    [CHAT, []],
    [{ kind: 'chat', id: ID, worker: 'a1/b2' }, [CHAT, { kind: 'chat', id: ID, worker: 'a1' }]],
    [{ kind: 'chat-new' }, []],
    [{ kind: 'org-routine', id: ID }, [{ kind: 'org-scheduled' }]],
    [{ kind: 'servers' }, []],
    [{ kind: 'settings' }, []],
    [{ kind: 'home', project: 'emma' }, [{ kind: 'servers' }]],
    [{ kind: 'station', project: AGENT, accountId: 'a1' }, [{ kind: 'servers' }, { kind: 'chats', project: AGENT }]],
    [{ kind: 'org-model', id: ID }, [{ kind: 'menu' }, { kind: 'org-models' }]],
    [{ kind: 'org-skill-revision', id: ID, revision: 3 }, [{ kind: 'menu' }, { kind: 'org-skills' }, { kind: 'org-skill', id: ID }]],
    [{ kind: 'org-memory-store', id: ID, file: 'team/plan.md' }, [{ kind: 'menu' }, { kind: 'org-memory' }, { kind: 'org-memory-store', id: ID, file: null }]],
    [{ kind: 'org-connector', id: ID, agent: AGENT, tab: 'agents' }, [{ kind: 'menu' }, { kind: 'org-connectors' }, { kind: 'org-connector', id: ID, tab: 'agents' }]],
    [{ kind: 'machine', id: AGENT, tab: 'files', path: 'a b/c?d.txt' }, [{ kind: 'menu' }, { kind: 'machines' }]],
    [{ kind: 'admin-user', id: 'user_2' }, []],
  ];

  test('with the pages Back goes to under it, down to the start screen', () => {
    for (const [screen, parents] of SCREENS) {
      keepLastScreen(screen);
      expect(takeLaunchScreens('#/')).toEqual([...parents, screen]);
    }
  });

  test('without the message a link opened it on, so a start does not jump there again', () => {
    keepLastScreen({ kind: 'chat', id: ID, message: 'message0001' });
    expect(takeLaunchScreens('#/')).toEqual([CHAT]);
    expect(leavesReopened(CHAT)).toBe(true);
  });

  test('once: a start uses the kept screen up, so one that breaks the app is not opened again', () => {
    keepLastScreen(CHAT);
    expect(takeLaunchScreens('#/')).toEqual([CHAT]);
    expect(readItem(KEY)).toBeNull();
    expect(takeLaunchScreens('#/')).toEqual([]);
  });

  test('a link that starts the app wins, and drops the kept screen', () => {
    for (const hash of ['#/auth', `#/${ORG}/chat/chat0000002`, '#/?from=link']) {
      keepLastScreen(CHAT);
      expect(takeLaunchScreens(hash)).toEqual([]);
      expect(readItem(KEY)).toBeNull();
    }
  });

  test('at its address of today when the organization was renamed', () => {
    keepLastScreen(CHAT);
    signIn('user_1', ORG, 'stage-box');
    expect(takeLaunchScreens('#/').map(routeHash)).toEqual([`#/stage-box/chat/${ID}`]);
  });
});

describe('what is never reopened', () => {
  test('a page of a moment: sign-in, approvals, setup and creation forms, legal and shared pages, the terminal, a bare server address', () => {
    const pages: Selection[] = [
      { kind: 'none' }, { kind: 'chat-home' }, { kind: 'launch' }, { kind: 'terms-of-use' }, { kind: 'privacy-policy' }, { kind: 'shared-chat', id: ID },
      { kind: 'terminal', project: AGENT }, { kind: 'approval', project: AGENT, id: 'abcde' }, { kind: 'access-approval', id: 'abcde' }, { kind: 'app-connect', grant: ID },
      { kind: 'org-model-add' }, { kind: 'org-model-sign-in', id: ID }, { kind: 'org-connector-new' }, { kind: 'add-chat', project: AGENT }, { kind: 'org-memory-note-new', id: ID },
      { kind: 'org-routine-new' }, { kind: 'home', project: 'emma.example.com' },
    ];
    for (const page of pages) {
      keepLastScreen(CHAT);
      keepLastScreen(page);
      expect(readItem(KEY)).toBeNull();
      writeItem(KEY, stored({ path: routeHash(page).replace('#/stage-labs', '#') }));
      expect(takeLaunchScreens('#/')).toEqual([]);
    }
  });

  test('anything after a sign-out, for another person or in another organization', () => {
    for (const leave of [() => { signIn('user_2'); }, () => { signIn('user_1', OTHER_ORG, 'snapshot'); }, () => { signIn('user_1', null, null); }, clearAccount]) {
      signIn();
      keepLastScreen(CHAT);
      leave();
      expect(takeLaunchScreens('#/')).toEqual([]);
    }
    keepLastScreen(CHAT);
    expect(readItem(KEY)).toBeNull();
    signIn();
    keepLastScreen(CHAT);
    forgetLastScreen();
    expect(takeLaunchScreens('#/')).toEqual([]);
  });

  test('a kept value that is not a screen of this app', () => {
    const paths = ['', '/', 'https://evil.example/#/chat', 'javascript:alert(1)', '#//evil.example', `#/${OTHER_ORG}/chat/${ID}`, `#/chat/${ID}/../..`, '#/chat/no', `#/${AGENT}/scheduled/%E0%A4%A`, '#/nowhere/at/all', 7, null];
    for (const raw of ['', 'null', '[]', '{', '"#/settings"', '{}', ...paths.map((path) => stored({ path }))]) {
      writeItem(KEY, raw);
      expect(takeLaunchScreens('#/')).toEqual([]);
    }
  });
});

test('only the person, the organization and the address without a query are kept', () => {
  keepLastScreen(CHAT);
  expect(JSON.parse(readItem(KEY) ?? '')).toEqual({ user: 'user_1', organization: ORG, path: `#/chat/${ID}` });
  writeItem(KEY, stored({ path: `#/chat/${ID}?code=secret` }));
  expect(takeLaunchScreens('#/')).toEqual([CHAT]);
});

test('a reopened screen that is gone goes to the start screen once, and no other screen does', () => {
  expect(leavesReopened(CHAT)).toBe(false);
  keepLastScreen(CHAT);
  takeLaunchScreens('#/');
  expect(leavesReopened({ kind: 'chat', id: 'chat0000002' })).toBe(false);
  expect(leavesReopened(CHAT)).toBe(true);
  expect(leavesReopened(CHAT)).toBe(false);
});
