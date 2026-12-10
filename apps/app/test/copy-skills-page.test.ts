import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-skills');
const source = { id: 'org_SOURCE00000000', name: 'Snapshot Labs', role: 'admin', slug: 'snapshot-labs' };
const target = { ...source, id: 'org_DESTINATION0000', name: 'Stage Labs', slug: 'stage-labs' };
const member = { ...target, id: 'org_MEMBER00000000', name: 'Member', role: 'member' };
const rows = [api.toSkillRow({ id: 'skill000001', name: 'alpha' }), api.toSkillRow({ id: 'skill000002', name: 'beta', origin: 'github' }), api.toSkillRow({ id: 'skill000003', name: 'gamma' })];
let orgs = { data: [source, target, member], error: null, refetch: () => undefined };
let skills = { data: { skills: rows, usage: null }, error: null, refetch: () => undefined };
let admin = true;
let actions, intros, selects, items, states, errors, skeletons, groups, loaders, bars, blocks;
let navs = [], copies = [];
let copy = () => Promise.resolve({ organization: target.id, copied: [], skipped: [] });
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
const SkeletonText = keep(() => bars);
const SkeletonBlock = keep(() => blocks);
const SwitchSkeleton = () => null;
const Actions = (props) => { actions = props; return null; };
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/check-box', () => ({ CheckBox: () => null }));
mock.module('@stage-labs/kit/react-native/choice-picker', () => ({ ChoicePicker: (props) => { selects.push({ ...props, value: props.value[0] ?? '' }); return null; } }));
mock.module('@metro-labs/client/auth/account', () => ({ activeAccount: () => ({ organization: source.id }) }));
mock.module('@metro-labs/client/api/org-skills', () => ({ ...api, copyOrgSkills: (...args) => { copies.push(args); return copy(); } }));
mock.module('./src/lib/queries.js', () => ({ useOrganizationsQuery: () => orgs, queryError: (err) => err.message }));
mock.module('./src/lib/org-skill-queries.js', () => ({ useOrgSkillsQuery: () => skills }));
mock.module('./src/lib/nav.js', () => ({ go: (to) => { navs.push(to); } }));
mock.module('./src/components/FieldLabel.js', () => ({ FieldLabel: wrap }));
mock.module('./src/components/TextLink.js', () => ({ TextLink: () => null }));
mock.module('./src/components/ui/Actions.js', () => ({ Actions }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: keep(() => states) }));
mock.module('./src/components/ui/Item.js', () => ({ Item: keep(() => items), ItemSkeleton: keep(() => skeletons) }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: (props) => { loaders.push(props); return wrap(props); }, SkeletonText, SkeletonBlock, SwitchSkeleton }));
mock.module('./src/components/ui/FocusFrame.js', () => ({ FocusFrame: wrap, FocusIntro: keep(() => intros) }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); }, Groups: wrap }));
mock.module('./src/components/skills/SkillList.js', () => ({ isSkillAdmin: () => admin }));
const { CopySkillsPage } = await import('./src/components/skills/CopySkills.tsx');
const { CopySkillsResult } = await import('./src/components/skills/CopySkillsResult.tsx');
const clear = () => { actions = undefined; intros = []; selects = []; items = []; states = []; errors = []; skeletons = []; groups = []; loaders = []; bars = []; blocks = []; };
const checks = () => items.filter((item) => item.trailing !== undefined).map((item) => item.trailing.props);
const selectLink = () => groups.find((group) => group.label === 'Skills').action.props;
const render = () => { clear(); return renderToStaticMarkup(createElement(CopySkillsPage)); };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
`;

const formCheck = `${fixture}
let release;
copy = () => new Promise((resolve) => { release = resolve; });
render();
assert.equal(intros[0].title, 'Copy skills to another organization');
assert.equal(loaders.length, 0);
assert.deepEqual(checks().map((c) => [c.name, c.value]), [['Copy alpha', true], ['Copy beta', true], ['Copy gamma', true]]);
assert.deepEqual(selects[0].options, [{ value: target.id, label: 'Stage Labs' }]);
assert.equal(selects[0].value, target.id);
assert.equal(selectLink().children, 'Select none');
assert.match(groups.find((g) => g.label === 'Skills').note, /never replaced.*GitHub source becomes a plain skill/);
assert.equal(actions.main.label, 'Copy 3 skills');
assert.equal(actions.main.disabled, false);
assert.equal(copies.length, 0);
actions.main.onPress();
actions.main.onPress();
assert.deepEqual(copies, [[target.id, ['skill000001', 'skill000002', 'skill000003']]]);
release({ organization: target.id, copied: [], skipped: [] });
await tick();
assert.deepEqual(navs, []);
actions.cancel.onPress();
assert.deepEqual(navs, [{ kind: 'org-skills' }]);

copies = [];
copy = () => Promise.reject(new Error('These skills need 30.0 MB.'));
render();
actions.main.onPress();
await tick();
await tick();
actions.main.onPress();
assert.equal(copies.length, 2);
`;

const statesCheck = `${fixture}
orgs = { ...orgs, data: [source, target, { ...target, id: 'org_THIRD000000000', name: 'Third' }] };
render();
assert.equal(selects[0].options.length, 2);
assert.equal(selects[0].value, '');
assert.equal(actions.main.disabled, true);
orgs = { ...orgs, data: [source, member] };
render();
assert.equal(states[0].title, 'No destination organization');
assert.match(states[0].text, /admin of another organization/);
assert.equal(actions.main.disabled, true);
orgs = { ...orgs, data: undefined };
const waiting = render();
assert.equal(loaders.length, 1);
assert.equal(blocks.length, 2);
assert.equal(bars.length, 2);
assert.equal(skeletons.length, 0);
assert.match(waiting, /Destination organization/);
assert.equal(selects.length, 0);
assert.equal(states.length, 0);
assert.equal(checks().length, 3);
assert.equal(actions.main.disabled, true);
orgs = { ...orgs, data: [source, target] };
skills = { ...skills, data: undefined };
render();
assert.equal(intros[0].title, 'Copy skills to another organization');
assert.match(intros[0].text, /copied with all its files/);
assert.equal(loaders.length, 2);
assert.equal(loaders[0].children.props.label, 'Skills');
assert.equal(loaders[1].children.type, Actions);
assert.equal(skeletons.length, 4);
assert.deepEqual(skeletons.map((row) => [typeof row.title, row.subtitle.length, row.trailing.type, row.chevron, row.leading]), Array(4).fill(['number', 2, SwitchSkeleton, undefined, undefined]));
assert.equal(selects[0].value, target.id);
assert.equal(selects[0].disabled, false);
const picks = groups.find((g) => g.label === 'Skills');
assert.match(picks.note, /never replaced\\.$/);
assert.equal(picks.action.type, SkeletonText);
assert.deepEqual(picks.action.props, { size: 'xs', width: 74 });
assert.equal(states.length, 0);
assert.deepEqual([actions.main.label, actions.main.disabled, actions.main.busy, actions.cancel.label, actions.cancel.disabled, actions.note, actions.error], ['Copy skills', true, undefined, undefined, undefined, undefined, undefined]);
actions.main.onPress();
assert.deepEqual([copies, navs], [[], []]);
actions.cancel.onPress();
assert.deepEqual([copies, navs], [[], [{ kind: 'org-skills' }]]);
assert.equal(checks().length, 0);
skills = { ...skills, error: new Error('Metro is down.') };
render();
assert.equal(errors[0].title, 'Could not load the skills');
assert.equal(errors[0].onRetry, skills.refetch);
assert.equal(loaders.length, 0);
assert.equal(skeletons.length, 0);
assert.equal(actions, undefined);
skills = { ...skills, data: { skills: [], usage: null }, error: null };
render();
assert.equal(states[0].title, 'No skill to copy');
assert.equal(actions, undefined);
skills = { ...skills, data: { skills: rows, usage: null } };
admin = false;
render();
assert.equal(states[0].title, 'Only an admin can copy skills');
assert.equal(actions, undefined);
assert.equal(copies.length, 0);
`;

const resultCheck = `${fixture}
let closed = 0;
const answer = {
  organization: target.id,
  copied: [{ id: 'skill000001', name: 'alpha', copy: 'copy0000001' }],
  skipped: [{ id: 'skill000002', name: 'beta', reason: 'The other organization already has a skill with this name.' }, { id: 'skill000004', name: null, reason: 'This skill is no longer in this organization.' }],
};
clear();
renderToStaticMarkup(createElement(CopySkillsResult, { done: { answer, destination: target }, onClose: () => { closed += 1; } }));
assert.equal(intros[0].title, '1 skill copied to Stage Labs');
assert.match(intros[0].text, /2 skills not copied/);
assert.ok(groups.some((g) => g.label === 'Not copied'));
assert.deepEqual(items.slice(0, 2).map((i) => [i.title, i.subtitle]), [['beta', 'The other organization already has a skill with this name.'], ['A skill no longer here', 'This skill is no longer in this organization.']]);
assert.deepEqual([items[2].title, items[2].href], ['Open Skills in Stage Labs', '#/stage-labs/skills']);
assert.equal(actions.cancel.label, 'Done');
actions.cancel.onPress();
assert.equal(closed, 1);
clear();
renderToStaticMarkup(createElement(CopySkillsResult, { done: { answer: { ...answer, skipped: [] }, destination: target }, onClose: () => undefined }));
assert.ok(!groups.some((g) => g.label === 'Not copied'));
assert.equal(items.length, 1);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('every skill starts picked, the only destination is chosen, and one press sends one copy without leaving the page', () => {
  verify(formCheck);
});

test('the page waits for what it shows, asks for an explicit destination and refuses a member', () => {
  verify(statesCheck);
});

test('the result says how many were copied, lists the skipped ones with their reason, and opens the other organization', () => {
  verify(resultCheck);
});
