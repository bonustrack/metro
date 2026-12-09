import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const EMMA = 'emma0000001';
const TONY = 'tony0000001';
const row = (agent, own, policy = {}) => ({ agent, name: agent, kind: 'box', policy, own });
const handbook = { id: 'st0re000001', name: 'Team handbook', slug: 'team-handbook', description: 'How we work.', notes: 2, bytes: 10, createdAt: 1, createdBy: null, ownAgent: null, agents: [row(EMMA, false, { write: 'ask' })] };
const emmas = { id: EMMA, name: "Emma's memory", slug: 'emma', description: '', notes: 12, bytes: 2048, createdAt: 1, createdBy: null, ownAgent: EMMA, agents: [row(EMMA, true), row(TONY, false)] };
const former = { ...emmas, id: 'gone0000001', name: "Old's memory", slug: 'old', ownAgent: null, agents: [] };
const servers = [{ id: EMMA, host: 'emma.ts.net', name: 'Emma', addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: 'emma' }];
let role = 'admin';
let stores;
let items, groups, states, errors, skeletons, pictures, marks, dims;
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
const account = await import('@metro-labs/client/auth/account');
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => ({ organization: 'org_01TESTOWNER000000', organizationSlug: 'stage-labs', role }) }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ link: 'blue' }) }));
mock.module('./src/lib/memory-queries.js', () => ({ useMemoryStoresQuery: () => stores }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err) => err.message }));
mock.module('./src/components/Icon.js', () => ({ Icon: () => null }));
mock.module('./src/components/connectors/AgentFace.js', () => ({ SummaryLine: () => null }));
mock.module('./src/components/skills/SkillMark.js', () => ({ FileMark: keep(() => marks) }));
mock.module('./src/components/skills/UsageParts.js', () => ({ Dimmed: (props) => { dims.push(props.dim); return wrap(props); } }));
mock.module('./src/components/memory/OrgMemoryGroups.js', () => ({ AgentPicture: keep(() => pictures) }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/RowsSkeleton.js', () => ({ RowsSkeleton: keep(() => skeletons) }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: keep(() => states) }));
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { items.push(props); return renderLeading(props.leading); } }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); } }));
const renderLeading = (leading) => (leading === undefined ? null : leading);
const { AgentCollections, OrgCollections } = await import('./src/components/memory/Collections.tsx');
const reset = () => { items = []; groups = []; states = []; errors = []; skeletons = []; pictures = []; marks = []; dims = []; };
const renderOrg = (props) => { reset(); renderToStaticMarkup(createElement(OrgCollections, { query: stores, onNew: () => undefined, servers, activity: null, ...props })); };
const renderAgent = (agent) => { reset(); renderToStaticMarkup(createElement(AgentCollections, { agent })); };
const answered = (data) => ({ data, error: null, refetch: () => undefined });
`;

const orgCheck = `${fixture}
stores = { data: undefined, error: null };
renderOrg();
assert.deepEqual([items.length, states.length, errors.length], [0, 0, 0]);
stores = { data: undefined, error: new Error('Metro is down.'), refetch: () => undefined };
renderOrg();
assert.equal(errors[0].title, 'Could not load the collections');
stores = answered(null);
renderOrg();
assert.deepEqual([items.length, groups.length, states.length], [0, 0, 0]);
stores = answered([]);
renderOrg();
assert.deepEqual([states[0].title, states[0].action.label], ['No collections yet', 'New collection']);
stores = answered([handbook, emmas, former]);
renderOrg({ activity: { agents: [{ id: EMMA, reads: 5, writes: 2 }], dim: true } });
assert.equal(groups[0].label, 'Collections');
assert.deepEqual(dims, [true]);
assert.deepEqual(items.map((item) => item.title), ["Emma's memory", 'Old\\'s memory', 'Team handbook']);
assert.deepEqual([items[0].subtitle, items[0].detail, items[0].value], ["Emma's own memory", '12 notes · 2 KB · 2 agents', '5 reads · 2 writes']);
assert.match(items[0].href, /memory\\/collections\\/emma0000001$/);
assert.deepEqual(pictures.map((picture) => picture.agent), [EMMA]);
assert.deepEqual([items[1].subtitle, items[1].value], ['12 notes · 2 KB · no agent', undefined]);
assert.match(items[1].href, /memory\\/collections\\/gone0000001$/);
assert.deepEqual([items[2].subtitle, items[2].detail], ['How we work.', '2 notes · 10 B · 1 agent']);
assert.equal(marks.length, 2);
assert.equal(groups[0].note, undefined);
role = 'member';
renderOrg();
assert.equal(groups[0].note, 'Only an admin of the organization creates collections and gives them to agents.');
stores = answered([]);
renderOrg();
assert.deepEqual([states[0].title, states[0].text, states[0].action], ['Nothing is shared with you here yet', 'An admin can share it.', undefined]);
role = 'admin';
`;

const agentCheck = `${fixture}
stores = { data: undefined, error: null };
renderAgent(EMMA);
assert.deepEqual([groups[0].label, skeletons.length, items.length], ['Collections', 1, 0]);
stores = answered(null);
renderAgent(EMMA);
assert.equal(groups.length, 0);
stores = answered([handbook, emmas]);
renderAgent(EMMA);
assert.deepEqual(items.map((item) => item.title), ['Team handbook', 'Add a collection']);
assert.match(items[0].href, /memory\\/collections\\/st0re000001$/);
assert.equal(groups[0].note, undefined);
renderAgent(TONY);
assert.deepEqual(items.map((item) => item.title), ["Emma's memory", 'Add a collection']);
stores = answered([emmas]);
renderAgent(EMMA);
assert.deepEqual(items.map((item) => item.title), ['Add a collection']);
assert.equal(groups[0].note, 'This agent has no other collection yet.');
role = 'member';
renderAgent(EMMA);
assert.equal(items.length, 0);
assert.equal(groups[0].note, 'Nothing is shared with you here yet. An admin can share it.');
reset();
renderToStaticMarkup(createElement(AgentCollections, { agent: EMMA, hideEmpty: true }));
assert.equal(groups.length, 0);
stores = answered([handbook, emmas]);
renderAgent(EMMA);
assert.equal(groups[0].note, 'Only an admin of the organization adds collections to agents.');
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test("the organization lists every collection, an agent's own with its picture and activity, a deleted agent's with no agent, each opening its collection page", () => {
  verify(orgCheck);
});

test("an agent's Memory tab lists the other collections it has, never its own, and an admin can add one", () => {
  verify(agentCheck);
});
