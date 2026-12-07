import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotFoundError } from '@metro-labs/client/api/client';
const STORE = 'st0re000001';
const note = (path, extra) => ({ id: 'note0000001', path, size: 10, revision: 1, updatedAt: 1, updatedBy: null, updatedKind: 'agent', deleted: false, ...extra });
const handbook = { id: STORE, name: 'Team handbook', slug: 'team-handbook', description: 'How we work.', notes: 1, bytes: 10, createdAt: 1, createdBy: null, agents: [{ agent: 'emma0000001', name: 'Emma', kind: 'box', policy: {} }] };
let role = 'admin';
let stores, list, servers;
let headers, states, errors, skeletons, agents, notePages, deleted, rows, texts, navs, refetched;
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
const answered = (data) => ({ data, error: null, refetch: () => { refetched.push('ok'); return Promise.resolve(); } });
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: () => null }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props.children); return null; } }));
const account = await import('@metro-labs/client/auth/account');
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => ({ organization: 'org_01TESTOWNER000000', organizationSlug: 'stage-labs', role }) }));
mock.module('./src/lib/memory-queries.js', () => ({ useMemoryStoresQuery: () => stores, useNoteListQuery: () => list, dropStore: () => undefined, refreshMemory: () => Promise.resolve() }));
mock.module('./src/lib/queries.js', () => ({ useServersQuery: () => servers, queryError: (err) => err.message }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useConnectorScope: () => 'scope' }));
mock.module('./src/lib/title.js', () => ({ useDocumentTitle: () => undefined }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => false }));
mock.module('./src/lib/nav.js', () => ({ go: (to) => { navs.push(to); } }));
mock.module('./src/components/agent/AgentDeepPage.js', () => ({ AgentDeepPage: wrap }));
mock.module('./src/components/FolderBrowser.js', () => ({ Crumbs: () => null, EntryRow: keep(() => rows) }));
mock.module('./src/components/DeleteMenu.js', () => ({ DeleteMenu: () => null }));
mock.module('./src/components/memory/StoreForm.js', () => ({ StoreFormModal: () => null }));
mock.module('./src/components/memory/StoreAgents.js', () => ({ StoreAgents: keep(() => agents) }));
mock.module('./src/components/memory/MemoryNotePage.js', () => ({ MemoryNotePage: keep(() => notePages) }));
mock.module('./src/components/memory/MovedMemory.js', () => ({ DeletedGroup: keep(() => deleted), UsageLine: () => null }));
mock.module('./src/components/ui/PageHeader.js', () => ({ PageHeader: keep(() => headers) }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/RowsSkeleton.js', () => ({ RowsSkeleton: keep(() => skeletons), SkeletonLine: () => null }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: keep(() => states) }));
mock.module('./src/components/ui/Group.js', () => ({ Group: wrap, Groups: wrap }));
const { StorePage } = await import('./src/components/memory/StorePage.tsx');
const render = (file = null) => { headers = []; states = []; errors = []; skeletons = []; agents = []; notePages = []; deleted = []; rows = []; texts = []; navs = []; refetched = []; renderToStaticMarkup(createElement(StorePage, { id: STORE, file })); };
`;

const statesCheck = `${fixture}
stores = { data: undefined, error: null };
list = { data: undefined, error: null };
servers = { data: [], error: null };
render();
assert.deepEqual([skeletons.length, headers.length, states.length, agents.length], [1, 1, 0, 0]);
stores = answered([handbook]);
servers = { data: undefined, error: null };
list = answered({ notes: [note('a.md')], usage: null });
render();
assert.deepEqual([skeletons.length, agents.length], [1, 0]);
servers = answered([]);
for (const gone of [answered(null), answered([{ ...handbook, id: 'other000001' }])]) {
  stores = gone;
  render();
  assert.equal(states[0].title, 'This shared memory is gone');
  states[0].action.onPress();
  assert.deepEqual(navs, [{ kind: 'org-memory' }]);
}
stores = answered([handbook]);
list = { data: undefined, error: new NotFoundError('not found') };
render();
assert.equal(states[0].title, 'This shared memory is gone');
list = { data: undefined, error: new Error('Metro is down.'), refetch: () => { refetched.push('list'); return Promise.resolve(); } };
render();
assert.deepEqual([errors[0].title, errors[0].text], ['Could not load this shared memory', 'Metro is down.']);
await errors[0].onRetry();
assert.deepEqual(refetched, ['ok', 'list']);
`;

const pageCheck = `${fixture}
stores = answered([handbook]);
list = answered({ notes: [note('people/less.md'), note('old.md', { id: 'note0000002', deleted: true })], usage: null });
servers = answered([]);
render();
assert.equal(headers[0].title, 'Team handbook');
assert.equal(headers[0].subtitle, 'How we work.');
assert.deepEqual(headers[0].crumbs.map((crumb) => crumb.label), ['Memory', 'Team handbook']);
assert.notEqual(headers[0].action, undefined);
assert.ok(texts.includes('Agents that have it find these notes at /memories/shared/team-handbook/'));
assert.equal(agents[0].store, handbook);
assert.equal(agents[0].admin, true);
assert.deepEqual(deleted.map((group) => [group.notes.length, group.shared]), [[2, true]]);
assert.deepEqual(rows.map((row) => row.name), ['people']);
assert.match(rows[0].href, /memory\\/shared\\/st0re000001\\/notes\\/people$/);
render('people');
assert.deepEqual([agents.length, deleted.length], [0, 0]);
assert.deepEqual(rows.map((row) => row.name), ['Less']);
assert.match(rows[0].href, /memory\\/shared\\/st0re000001\\/notes\\/people\\/less\\.md$/);
render('people/less.md');
assert.deepEqual(notePages[0], { place: { kind: 'store', store: STORE, name: 'Team handbook' }, path: 'people/less.md' });
role = 'member';
render();
assert.equal(headers[0].action, undefined);
assert.equal(agents[0].admin, false);
assert.ok(texts.includes('Only an admin of the organization can change these notes here. You can read them and their versions.'));
list = answered({ notes: [], usage: null });
render();
assert.equal(states[0].title, 'No notes yet');
assert.equal(states[0].action, undefined);
role = 'admin';
render();
states[0].action.onPress();
assert.deepEqual(navs, [{ kind: 'org-memory-note-new', id: STORE }]);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('a shared memory page waits for the store, its notes and the agent list, then says when it is gone or failed', () => {
  verify(statesCheck);
});

test('a shared memory page shows its header, path, notes, who has it and deleted notes, and opens a note as its own page', () => {
  verify(pageCheck);
});
