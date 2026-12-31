import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { clearAccount } from '@metro-labs/client/auth/account';
import { looksLikeHost } from '@metro-labs/client/auth/daemon';
import { noteRoutedOrganization } from '@metro-labs/client/auth/org-route';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { Line } from '@metro-labs/core/lines';
import { RETIRED_STATIONS, STATIONS } from '@metro-labs/core/station-names';
import { linkHash } from '../src/lib/app-link.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const ID = 'chat0000001';
const AGENT = 'agent000001';
const GRANT = 'AbCdEfGhIjKlMnOpQrStUvWx';

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  noteRoutedOrganization(null);
});

afterEach(() => {
  clearAccount();
});

describe('a link of the app opens the page metro.box has at the same address', () => {
  const PATHS = ['', 'agents', 'settings', 'members', 'new', `connect/${GRANT}`, `chat/${ID}`, `stage-labs/chat/${ID}`, `stage-labs/emma/approvals/abcde`, 'emma', 'emma/channel/a1/write', 'stage-labs/skills', 'admin/users/user_2'];

  test('with two or three slashes, in both apps, with or without a last slash', () => {
    for (const path of PATHS) {
      for (const start of ['metro://', 'metro:///', 'metro-dev://', 'metro-dev:///', 'METRO://']) expect(linkHash(`${start}${path}`)).toBe(`#/${path}`);
      expect(linkHash(`metro://${path}/`)).toBe(`#/${path}`);
    }
  });

  test('also the pages whose address holds more than plain letters', () => {
    const pages: Selection[] = [
      { kind: 'chat', id: ID, worker: 'a1' },
      { kind: 'org-connector', id: ID, agent: AGENT, tab: 'agents' },
      { kind: 'org-memory-store', id: ID, file: 'team/plan.md' },
      { kind: 'org-skill-revision', id: ID, revision: 3 },
      { kind: 'scheduled-job', project: AGENT, id: 'cron-agent:1' },
      { kind: 'machine', id: AGENT, tab: 'files', path: 'a b/c?d.txt' },
    ];
    for (const page of pages) expect(routeSelection(linkHash(`metro://${routeHash(page).slice(2)}`) ?? '')).toEqual(page);
  });

  test('without its query: a link cannot carry an answer or an action', () => {
    expect(linkHash('metro://settings?org_connector=handoff')).toBe('#/settings');
    expect(linkHash('metro://login?redirect=%2Fevil.example')).toBe('#/login');
    expect(linkHash(`metro://connect/${GRANT}#allow`)).toBe(`#/connect/${GRANT}`);
  });
});

describe('a link that is not a page', () => {
  test('a channel line address opens home, whatever its station', () => {
    const lines = [
      Line.webhook('hook1'),
      Line.telegram('telegram-bot', 'a1', -100123, 7),
      Line.telegram('telegram', 'a1', 42),
      Line.connector(AGENT, ID),
      ...[...STATIONS, ...RETIRED_STATIONS, 'metro', 'claude', 'user', 'attachment'].map((station) => `metro://${station}/a1/0123456789abcdef`),
      'metro://whatsapp/a1/41790000000@s.whatsapp.net',
      'metro://user',
    ];
    for (const line of lines) expect(linkHash(line)).toBe('#/');
  });

  test('a host opens home: its page would add that server by itself', () => {
    for (const host of ['evil.example', '127.0.0.1:8420', 'https%3A%2F%2Fevil.example', 'evil%2Eexample', 'stage-labs/evil.example', 'stage-labs/evil%2Eexample/run', 'x.tail1234.ts.net/connectors']) expect(linkHash(`metro://${host}`)).toBe('#/');
  });

  test('an address written to be read twice opens home', () => {
    for (const trick of ['%252e%252e', 'a/../evil', 'a/%2e%2e/evil', 'chat%2Fx', 'chat%5Cx', 'chat\\x', 'a\tb', 'a%00b', 'stage-labs/%2565vil%252Eexample', '%', '%E0%A4%A', '\ud800']) {
      const hash = linkHash(`metro://${trick}`) ?? '';
      expect(hash).toBe('#/');
      expect(looksLikeHost(hash)).toBe(false);
    }
  });

  test('the return of a sign-in and the link of the dev client are left to their owners', () => {
    for (const link of ['metro://auth#/auth/code', 'metro-dev://auth', 'metro://auth/code', 'metro-dev://expo-development-client/?url=https%3A%2F%2Fu.expo.dev%2Fx']) expect(linkHash(link)).toBeNull();
  });
});

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const pushed = [];
mock.module('react-native', () => ({ Platform: { OS: 'android' } }));
mock.module('expo-router', () => ({ router: { push: (path) => pushed.push(path), replace: () => assert.fail('a link never replaces a page') } }));
mock.module('expo/fetch', () => ({ fetch: globalThis.fetch }));

const { prepareLocation, noteRouteHash } = await import('./src/lib/location.js');
const { redirectSystemPath } = await import('./src/app/+native-intent.js');
prepareLocation();

const cold = (path) => redirectSystemPath({ path, initial: true });
assert.equal(cold('metro-dev:///'), '/');
assert.equal(cold('metro://connect/grant0000001'), '/connect/grant0000001');
assert.equal(cold('metro://xmtp/a1/chat'), '/');
assert.equal(cold('metro-dev://expo-development-client/?url=x'), '/');
assert.deepEqual(pushed, []);

const warm = (path) => {
  assert.equal(redirectSystemPath({ path, initial: false }), null);
  return pushed.splice(0);
};
noteRouteHash('#/stage-labs/chat/chat0000001');
assert.deepEqual(warm('metro://connect/grant0000001'), ['/connect/grant0000001']);
assert.deepEqual(warm('metro://xmtp/a1/chat'), ['/']);
assert.deepEqual(warm('metro://stage-labs/chat/chat0000001'), []);
assert.deepEqual(warm('metro://chat/chat0000001'), []);
assert.deepEqual(warm('metro://auth#/auth/code'), []);
assert.deepEqual(warm('metro-dev://expo-development-client/?url=x'), []);
`;

test('a link starts the app on its page, or opens it over the page that is shown, once', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
