import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const EMMA = { kind: 'box', id: 'agent000001', name: 'Emma', host: 'emma.tail0000.ts.net', addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: 'emma' };
const SAM = { membershipId: 'om_1', userId: 'user_01SAM', email: 'sam@acme.test', name: 'Sam Sales', picture: 'https://img.test/sam.png', role: 'member' };
const call = (id, extra) => ({ id, agent: EMMA.id, user: null, agentName: 'Emma', connector: null, connectorKey: 'notion', connectorName: 'Notion', connectorUrl: null, tool: 'search', toolTitle: null, outcome: 'ok', ms: 1, at: 1, kind: 'call', ...extra });
const AGENT = call('call0000001', {});
const OWN = call('call0000002', { agent: null, user: SAM.userId, agentName: 'Sam (then)' });
const PENDING = { data: undefined, error: null };
const MEMBERS = { data: { members: [SAM] }, error: null };
const FAILED = { data: undefined, error: new Error('Metro did not answer.') };
const page = (calls) => ({ calls, waiting: 0, loaded: true, error: null, retry: () => Promise.resolve(), complete: true, earlier: { busy: false, error: null, load: () => undefined } });
const answered = (calls) => ({ data: calls, error: null, refetch: () => Promise.resolve() });
let feeds, latests, organizations;
let skeletons, avatars, texts, errors;
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
function useStep(list) {
  const [at, setAt] = useState(0);
  if (at < list.length - 1) setAt(at + 1);
  return list[at];
}
mock.module('react-native', () => ({
  StyleSheet: { create: (styles) => styles, flatten: (styles) => Object.assign({}, ...styles) },
  View: wrap,
  Platform: { OS: 'web' },
  Animated: { View: wrap, Value: class { interpolate() { return 0; } }, timing: () => ({ start: () => undefined }) },
}));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: () => null }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props.children); return null; } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ border: 'grey', bg: 'black', danger: 'red', success: 'green' }) }));
mock.module('./src/components/Icon.js', () => ({ Icon: () => null }));
mock.module('./src/components/AgentAvatar.js', () => ({ AgentAvatar: keep(() => avatars) }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: () => null, ConnectorFaviconSkeleton: () => null }));
mock.module('./src/components/RouteLink.js', () => ({ RouteLink: wrap }));
mock.module('./src/components/home/SectionParts.js', () => ({ SectionLink: () => null }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: keep(() => skeletons), SkeletonBlock: () => null, SkeletonText: () => null }));
mock.module('./src/components/ui/Group.js', () => ({ Group: wrap, Rows: wrap }));
mock.module('./src/lib/activity-feed.js', () => ({ useActivityFeed: () => useStep(feeds), useLatestActivity: () => useStep(latests), useFreshIds: () => new Set() }));
mock.module('./src/lib/queries.js', () => ({ useOrganizationQuery: () => useStep(organizations), useServersQuery: () => ({ data: [EMMA], error: null }), queryError: (err) => err.message }));
mock.module('./src/lib/technical.js', () => ({ useTechnicalDetails: () => false }));
mock.module('./src/lib/page-scroll.js', () => ({ scrollPageToTop: () => undefined }));
const { ActivityFeed } = await import('./src/components/activity/ActivityFeed.tsx');
const { LatestCalls } = await import('./src/components/activity/LatestCalls.tsx');
const reset = () => { skeletons = []; avatars = []; texts = []; errors = []; };
const renderFeed = () => { reset(); renderToStaticMarkup(createElement(ActivityFeed, { agent: null })); };
const renderLatest = () => { reset(); renderToStaticMarkup(createElement(LatestCalls, { filter: { agent: null, connector: null }, servers: [EMMA] })); };
const faces = () => avatars.map((avatar) => [avatar.seed, avatar.src]);
`;

const feedCheck = `${fixture}
feeds = [page([OWN, AGENT])];
organizations = [PENDING];
renderFeed();
assert.deepEqual([skeletons.length, avatars.length], [1, 0]);
organizations = [MEMBERS];
renderFeed();
assert.equal(skeletons.length, 0);
assert.deepEqual(faces(), [[SAM.userId, SAM.picture], [EMMA.host, null]]);
assert.ok(texts.includes('Sam Sales') && texts.includes('own access') && !texts.includes('Sam (then)'));
organizations = [FAILED];
renderFeed();
assert.equal(skeletons.length, 0);
assert.deepEqual(faces(), [[SAM.userId, null], [EMMA.host, null]]);
assert.ok(texts.includes('Sam (then)'));
feeds = [page([AGENT])];
organizations = [PENDING];
renderFeed();
assert.deepEqual([skeletons.length, avatars.length], [1, 0]);
feeds = [page([AGENT]), page([OWN, AGENT])];
organizations = [PENDING, MEMBERS];
renderFeed();
assert.equal(skeletons.length, 0);
assert.deepEqual(faces(), [[SAM.userId, SAM.picture], [EMMA.host, null]]);
feeds = [{ ...page([]), loaded: false }];
organizations = [MEMBERS];
renderFeed();
assert.deepEqual([skeletons.length, avatars.length], [1, 0]);
feeds = [{ ...page([]), loaded: false, error: 'Metro is down.' }];
organizations = [PENDING];
renderFeed();
assert.deepEqual([skeletons.length, errors.length, errors[0].text], [0, 1, 'Metro is down.']);
`;

const latestCheck = `${fixture}
latests = [answered([OWN, AGENT])];
organizations = [PENDING];
renderLatest();
assert.deepEqual([skeletons.length, avatars.length, errors.length], [1, 0, 0]);
latests = [{ ...answered([OWN, AGENT]), error: new Error('Metro did not answer.') }];
renderLatest();
assert.deepEqual([skeletons.length, avatars.length, errors.length], [1, 0, 0]);
latests = [answered([OWN, AGENT])];
organizations = [MEMBERS];
renderLatest();
assert.equal(skeletons.length, 0);
assert.deepEqual(faces(), [[SAM.userId, SAM.picture], [EMMA.host, null]]);
assert.ok(texts.includes('Sam Sales') && !texts.includes('Sam (then)'));
latests = [answered([AGENT])];
organizations = [PENDING];
renderLatest();
assert.deepEqual([skeletons.length, avatars.length], [1, 0]);
latests = [answered([AGENT]), answered([OWN, AGENT])];
organizations = [PENDING, MEMBERS];
renderLatest();
assert.equal(skeletons.length, 0);
assert.deepEqual(faces(), [[SAM.userId, SAM.picture], [EMMA.host, null]]);
latests = [{ data: undefined, error: null, refetch: () => Promise.resolve() }];
renderLatest();
assert.deepEqual([skeletons.length, errors.length], [1, 0]);
latests = [{ data: undefined, error: new Error('Metro is down.'), refetch: () => Promise.resolve() }];
renderLatest();
assert.deepEqual([skeletons.length, errors.length, errors[0].text], [0, 1, 'Metro is down.']);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test("the full feed keeps its skeleton until both the calls and the members are known, then shows a person's picture and name once", () => {
  verify(feedCheck);
});

test("the latest calls wait for the members the same way, even when no call is a person's yet", () => {
  verify(latestCheck);
});
