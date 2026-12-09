import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const DAY = 86_400_000;
const NOW = Date.now();
const bands = (a, b, c) => [{ days: 30, notes: a }, { days: 60, notes: b }, { days: 90, notes: c }];
const agent = (id, extra) => ({ id, name: id, remote: false, notes: 0, bytes: 0, reads: 0, writes: 0, lastReadAt: null, lastWriteAt: null, notRead: bands(0, 0, 0), ...extra });
const loaded = {
  days: 30, since: NOW - 29 * DAY, reads: 5, writes: 2, notes: 3, bytes: 2048, perDay: [],
  agents: [agent('emma0000001', { notes: 2, bytes: 1024, reads: 5, writes: 2, lastReadAt: NOW - DAY, notRead: bands(1, 0, 0) }), agent('tony0000001', { notes: 1, bytes: 1024 }), agent('lisa0000001')],
  mostRead: [{ agent: 'emma0000001', note: 'note0000001', path: 'people/less.md', reads: 5, lastReadAt: NOW - DAY }],
};
let role = 'admin';
let narrow = false;
let usage, servers;
let stores = { data: [], error: null };
let items, groups, states, errors, skeletons, tiles, charts, texts, navs, collections, order;
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props.children); return null; } }));
const account = await import('@metro-labs/client/auth/account');
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => ({ organization: 'org_01TESTOWNER000000', organizationSlug: 'stage-labs', role }) }));
mock.module('./src/lib/memory-queries.js', () => ({ useOrgMemoryUsageQuery: () => usage, useMemoryStoresQuery: () => stores }));
mock.module('./src/components/memory/Collections.js', () => ({ OrgCollections: (props) => { collections.push(props); order.push('Collections'); return null; } }));
mock.module('./src/components/memory/StoreForm.js', () => ({ StoreFormModal: () => null }));
mock.module('./src/components/ui/RoundButton.js', () => ({ RoundButton: () => null }));
mock.module('./src/lib/queries.js', () => ({ useServersQuery: () => servers, queryError: (err) => err.message }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useConnectorScope: () => 'scope' }));
mock.module('./src/lib/title.js', () => ({ useDocumentTitle: () => undefined }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => narrow }));
mock.module('./src/lib/nav.js', () => ({ go: (to) => { navs.push(to); } }));
mock.module('./src/components/shell/TabRoot.js', () => ({ TabRoot: wrap }));
mock.module('./src/components/AgentAvatar.js', () => ({ AgentAvatar: () => null }));
mock.module('./src/components/activity/CallTiles.js', () => ({ CallTiles: keep(() => tiles) }));
mock.module('./src/components/skills/UsageParts.js', () => ({ Dimmed: wrap, UsageTitle: () => null }));
mock.module('./src/components/memory/MemoryUsage.js', () => ({ ReadsAndWrites: keep(() => charts) }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/RowsSkeleton.js', () => ({ RowsSkeleton: keep(() => skeletons) }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: keep(() => states) }));
mock.module('./src/components/ui/Item.js', () => ({ Item: keep(() => items) }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); order.push(props.label); return wrap(props); }, Groups: wrap }));
const { OrgMemoryPage } = await import('./src/components/memory/OrgMemory.tsx');
const render = () => { items = []; groups = []; states = []; errors = []; skeletons = []; tiles = []; charts = []; texts = []; navs = []; collections = []; order = []; renderToStaticMarkup(createElement(OrgMemoryPage)); };
const answered = (data) => ({ data, error: null, isPlaceholderData: false, refetch: () => undefined });
`;

const statesCheck = `${fixture}
usage = { data: undefined, error: null, refetch: () => undefined };
servers = { data: [], error: null };
render();
assert.equal(skeletons.length, 1);
assert.deepEqual([states.length, groups.length, tiles.length, collections.length], [0, 0, 0, 0]);
usage = answered(loaded);
stores = { data: undefined, error: null };
render();
assert.deepEqual([skeletons.length, groups.length, collections.length], [1, 0, 0]);
stores = { data: [], error: null };
usage = answered(loaded);
servers = { data: undefined, error: null };
render();
assert.equal(skeletons.length, 1);
assert.equal(groups.length, 0);
usage = { data: undefined, error: new Error('Metro is down.'), refetch: () => undefined };
servers = { data: [], error: null };
render();
assert.equal(errors[0].title, 'Could not load how the memory is used');
assert.equal(errors[0].text, 'Metro is down.');
assert.equal(collections.length, 1);
assert.equal(collections[0].activity, null);
usage = answered({ ...loaded, notes: 0, bytes: 0, reads: 0, writes: 0, agents: [agent('lisa0000001')], mostRead: [] });
render();
assert.equal(states[0].title, 'No notes yet');
assert.equal(states[0].action.label, 'Add an agent');
states[0].action.onPress();
assert.deepEqual(navs, [{ kind: 'launch' }]);
assert.equal(groups.length, 0);
assert.deepEqual(order, ['Collections']);
role = 'member';
render();
assert.deepEqual([states.length, order], [0, ['Collections']]);
stores = { data: [{ id: 'st0re000001' }], error: null };
render();
assert.deepEqual([states[0].text, states[0].action], ['No note in the collections shared with you yet.', undefined]);
`;

const pageCheck = `${fixture}
usage = answered(loaded);
servers = { data: undefined, error: new Error('no list') };
render();
assert.equal(skeletons.length, 0);
assert.deepEqual(groups.map((group) => group.label), ['Most read', 'Not read']);
assert.deepEqual(order, ['Collections', 'Most read', 'Not read']);
assert.equal(collections[0].query, stores);
assert.deepEqual(collections[0].activity, { agents: loaded.agents, dim: false });
assert.equal(collections[0].servers, undefined);
assert.deepEqual(tiles[0].tiles.map((tile) => tile.label), ['Reads', 'Writes', 'Notes', 'Agents with memory']);
assert.equal(charts[0].reads, 5);
assert.equal(items[0].title, 'Less');
assert.match(items[0].href, /memory\\/collections\\/emma0000001\\/notes\\/people\\/less\\.md$/);
assert.match(items[0].subtitle, /^emma0000001 · people · last read/);
assert.deepEqual([items[1].title, items[1].subtitle, items[1].value], ['emma0000001', '1 not read in 30 days', '1 note']);
assert.match(items[1].href, /memory\\/collections\\/emma0000001$/);
assert.equal(items.length, 2);
narrow = true;
render();
assert.deepEqual(order, ['Collections', 'Most read', 'Not read']);
narrow = false;
usage = answered({ ...loaded, reads: 0, mostRead: [], agents: loaded.agents.map((row) => ({ ...row, reads: 0, lastReadAt: null })) });
render();
assert.deepEqual(groups.map((group) => group.label), []);
assert.deepEqual(order, ['Collections']);
assert.match(charts[0].noReads, /^No note has been read yet: reads count only when a note is read through Metro, and agents with a server start once Metro is updated/);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('the Memory page waits for the usage and the agent list, shows a failure with Retry, and an empty organization once', () => {
  verify(statesCheck);
});

test('the Memory page shows the tiles, the charts, the collections with their activity, Most read and Not read, all inside the organization, and one sentence while nothing was read', () => {
  verify(pageCheck);
});
