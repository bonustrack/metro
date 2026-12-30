import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const program = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const member = (id, name, role = 'member') => ({ membershipId: id, userId: 'user_' + id, email: id + '@stage.box', name, picture: null, role });
const ROLES = [{ id: 'role_everyone', name: 'Everyone', builtin: 'everyone', members: [], createdAt: 1 }, { id: 'role_sales', name: 'Sales', builtin: null, members: ['om_ann'], createdAt: 1 }];
const MEMBERS = [member('om_less', 'Less', 'admin'), member('om_ann', 'Ann'), member('om_bob', 'Bob')];
const ready = (data) => ({ data, error: null, refetch: () => undefined });
let grants, roles, organization;
let blocked = [];
let items, groups, controls, removes, buttons, errors, skeletons, texts;
const wrap = ({ children }) => createElement('div', null, children);
const keep = (list) => (props) => { list().push(props); return null; };
const query = await import('@tanstack/react-query');
mock.module('@tanstack/react-query', () => ({ ...query, useQueryClient: () => ({}) }));
mock.module('react-native', () => ({ StyleSheet: { create: (styles) => styles, flatten: (styles) => Object.assign({}, ...styles) }, View: wrap }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props.children); return null; } }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: keep(() => buttons) }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ border: 'grey' }) }));
mock.module('./src/lib/queries.js', () => ({ useOrganizationQuery: () => organization, queryError: (err) => err.message }));
mock.module('./src/lib/people-queries.js', () => ({ useGrantsQuery: () => ({ ...grants, data: Array.isArray(grants.data) ? { grants: grants.data, blocked } : grants.data }), useRolesQuery: () => roles, keepGrants: () => undefined }));
mock.module('./src/components/people/SubjectFace.js', () => ({ SubjectFace: () => null, FaceSkeleton: () => null }));
mock.module('./src/components/DeleteMenu.js', () => ({ DeleteMenu: keep(() => removes) }));
mock.module('./src/components/ui/PermissionControl.js', () => ({ PermissionControl: keep(() => controls), PermissionControlSkeleton: () => null }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: keep(() => errors) }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: keep(() => skeletons), SkeletonText: () => null, SkeletonBlock: () => null }));
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { items.push(props); return props.trailing ?? null; }, ItemSkeleton: () => null }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); }, Groups: wrap }));
const { People } = await import('./src/components/people/People.tsx');
const render = (item, name = 'Team handbook') => { items = []; groups = []; controls = []; removes = []; buttons = []; errors = []; skeletons = []; texts = []; return renderToStaticMarkup(createElement(People, { item, name })); };
const MEMORY = { kind: 'memory', id: 'st0re000001' };

roles = ready(ROLES);
organization = ready({ members: MEMBERS });
grants = ready(null);
assert.equal(render(MEMORY), '');
assert.deepEqual([groups.length, skeletons.length, errors.length], [0, 0, 0]);
grants = ready([]);
roles = ready(null);
assert.equal(render(MEMORY), '');
roles = { data: undefined, error: null };
grants = { data: undefined, error: null };
render(MEMORY);
assert.deepEqual([groups.map((group) => group.label), skeletons.length, errors.length], [['People'], 1, 0]);
grants = { data: undefined, error: new Error('Metro did not answer.'), refetch: () => undefined };
roles = ready(ROLES);
render(MEMORY);
assert.deepEqual([errors.length, errors[0].title, skeletons.length], [1, 'Could not load who can use it', 0]);

grants = ready([{ subject: { kind: 'role', id: 'role_sales' }, policy: { write: 'ask' }, createdAt: 1 }, { subject: { kind: 'member', id: 'om_bob' }, policy: {}, createdAt: 1 }]);
render(MEMORY);
assert.deepEqual(groups.map((group) => [group.label, group.note]), [['People', 'Admins always have it.'], ['People without access', undefined]]);
assert.ok(texts.includes('Sales') && texts.includes('Bob'));
assert.deepEqual(controls.map((control) => control.value), ['allow', 'ask', 'ask', 'allow', 'allow', 'allow']);
assert.deepEqual(removes.map((remove) => remove.title), ['Remove Sales?', 'Remove Bob?']);
assert.deepEqual(items.map((item) => item.title), ['Everyone']);
assert.deepEqual(buttons.map((button) => button.label), ['Add']);

render({ kind: 'connector', id: 'c0nnect0r01' }, 'Notion');
assert.equal(controls.length, 4);

grants = ready([]);
render({ kind: 'skill', id: 'sk1ll000001' }, 'Writing');
assert.ok(texts.includes('Only admins have it for now.'));
assert.deepEqual(items.map((item) => item.title), ['Everyone', 'Sales', 'Ann', 'Bob']);
assert.deepEqual([controls.length, buttons.length], [0, 4]);
grants = ready([{ subject: { kind: 'role', id: 'role_everyone' }, policy: null, createdAt: 1 }]);
render({ kind: 'gateway' }, 'Gateway');
assert.deepEqual(items.map((item) => item.title), ['Everyone', 'Sales']);
blocked = ['om_ann'];
render({ kind: 'gateway' }, 'Gateway');
assert.deepEqual(items.map((item) => [item.title, item.subtitle]).at(-1), ['Ann', 'Turned off for this member']);
assert.deepEqual([controls.length, removes.length, removes[0].lines], [0, 1, ['Members lose the gateway unless a role or their own access still gives it. Admins keep it.']]);
`;

test('the People section hides on an api without grants, loads and fails honestly, and lists who has an item and who can be added', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
