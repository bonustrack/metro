import { describe, expect, test } from 'bun:test';
import { addRoleMember, createRole, deleteRole, fetchRoles, isEveryone, removeRoleMember, renameRole, toRole, toRoles } from '../src/api/roles.js';
import { deleteGrant, fetchGrants, fetchMemberItems, grantPath, putGrant, setMemberItem, takesPolicy, toGrant, toGrants } from '../src/api/grants.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

const API = 'https://api.metro.box/api';
const EVERYONE = 'role_01JEVERYONE00000000000000A';
const SALES = 'role_01JSALES0000000000000000AB';
const LESS = 'om_01JLESS00000000000000000AB';
const ANN = 'om_01JANN000000000000000000AB';
const CONNECTOR = 'c0nnect0r01';

const EVERYONE_VIEW = { id: EVERYONE, name: 'Everyone', builtin: 'everyone', members: [], createdAt: 1_796_000_000_000 };
const SALES_VIEW = { id: SALES, name: 'Sales', builtin: null, members: [LESS, ANN], createdAt: 1_796_000_000_001 };

signedIn();

describe('reading roles', () => {
  test('a role keeps what it can, Everyone never lists members, and a bad row is dropped', () => {
    expect(toRole(SALES_VIEW)).toEqual(SALES_VIEW);
    expect(toRole({ ...EVERYONE_VIEW, members: [LESS] })).toEqual(EVERYONE_VIEW);
    expect(isEveryone(toRole(EVERYONE_VIEW) ?? { builtin: null })).toBe(true);
    expect(toRole({ id: SALES, name: 'Sales', builtin: 'admins', members: [LESS, LESS, '', 3], createdAt: 'x' })).toEqual({ id: SALES, name: 'Sales', builtin: null, members: [LESS], createdAt: null });
    for (const bad of [null, 'x', { id: SALES }, { id: '', name: 'A' }, { id: SALES, name: '  ' }, { id: 3, name: 'A' }]) expect(toRole(bad)).toBeNull();
    expect(toRoles({ roles: [EVERYONE_VIEW, { id: 1 }, SALES_VIEW] }).map((role) => role.name)).toEqual(['Everyone', 'Sales']);
    expect(() => toRoles({ role: SALES_VIEW })).toThrow('unexpected');
  });

  test('the list comes from api.metro.box, and an api without the route says roles are not offered', async () => {
    serve({ roles: [EVERYONE_VIEW, SALES_VIEW] });
    expect((await fetchRoles())?.map((role) => role.id)).toEqual([EVERYONE, SALES]);
    expect(calls[0]).toMatchObject({ url: `${API}/roles`, method: 'GET' });
    serve({ error: 'not found' }, 404);
    expect(await fetchRoles()).toBeNull();
    serve({ error: 'boom' }, 500);
    await expect(fetchRoles()).rejects.toThrow('boom');
  });
});

describe('changing roles', () => {
  test('creates, renames and deletes a role, and reads it back', async () => {
    serve({ role: SALES_VIEW });
    expect((await createRole('  Sales ')).id).toBe(SALES);
    expect(calls.at(-1)).toEqual({ url: `${API}/roles`, method: 'POST', body: { name: 'Sales' } });
    await renameRole(SALES, ' Sales team ');
    expect(calls.at(-1)).toEqual({ url: `${API}/roles/${SALES}`, method: 'PATCH', body: { name: 'Sales team' } });
    serve({ deleted: true });
    await deleteRole(SALES);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/roles/${SALES}`, method: 'DELETE' });
    serve({});
    await expect(deleteRole(SALES)).rejects.toThrow('unexpected');
    await expect(renameRole(SALES, 'x')).rejects.toThrow('unexpected');
  });

  test('adds and removes a member by membership id', async () => {
    serve({ role: SALES_VIEW });
    expect((await addRoleMember(SALES, LESS)).members).toEqual([LESS, ANN]);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/roles/${SALES}/members/${LESS}`, method: 'PUT' });
    await removeRoleMember(SALES, ANN);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/roles/${SALES}/members/${ANN}`, method: 'DELETE' });
  });

  test('a refusal carries the sentence the api gives', async () => {
    serve({ error: 'A role named Sales already exists.' }, 409);
    await expect(createRole('sales')).rejects.toThrow('A role named Sales already exists.');
    serve({ error: 'Only an admin can change roles.' }, 403);
    await expect(addRoleMember(SALES, LESS)).rejects.toThrow('Only an admin can change roles.');
  });
});

const GRANT_ROWS = [
  { subject: { kind: 'role', id: EVERYONE }, policy: {}, createdAt: 1 },
  { subject: { kind: 'member', id: LESS }, policy: { write: 'ask', tools: { delete: 'deny', x: 'maybe' } }, createdAt: 2 },
];

describe('grants', () => {
  test('a grant keeps its subject and policy, and drops what it cannot read', () => {
    expect(toGrant(GRANT_ROWS[1])).toEqual({ subject: { kind: 'member', id: LESS }, policy: { write: 'ask', tools: { delete: 'deny' } }, createdAt: 2 });
    expect(toGrant({ subject: { kind: 'role', id: SALES }, policy: null })).toEqual({ subject: { kind: 'role', id: SALES }, policy: null, createdAt: null });
    for (const bad of [null, {}, { subject: { kind: 'agent', id: 'x' } }, { subject: { kind: 'role', id: '' } }, { subject: 'x' }]) expect(toGrant(bad)).toBeNull();
    expect(toGrants({ grants: [...GRANT_ROWS, { subject: { kind: 'role', id: EVERYONE }, policy: null }, 'x'] })).toHaveLength(2);
    expect(() => toGrants({ grant: [] })).toThrow('unexpected');
  });

  test('every kind has its address, and only connectors and collections carry a policy', () => {
    expect(grantPath({ kind: 'connector', id: CONNECTOR })).toBe(`/connector/${CONNECTOR}`);
    expect(grantPath({ kind: 'memory', id: 'st0re000001' })).toBe('/memory/st0re000001');
    expect(grantPath({ kind: 'skill', id: 'sk1ll000001' })).toBe('/skill/sk1ll000001');
    expect(grantPath({ kind: 'gateway' })).toBe('/gateway');
    expect((['connector', 'memory', 'skill', 'gateway'] as const).map(takesPolicy)).toEqual([true, true, false, false]);
  });

  test('reads the grants, and a 404 means the route or the item is not there', async () => {
    serve({ grants: GRANT_ROWS });
    expect((await fetchGrants({ kind: 'connector', id: CONNECTOR }))?.grants.map((grant) => grant.subject.id)).toEqual([EVERYONE, LESS]);
    expect(calls[0]).toMatchObject({ url: `${API}/grants/connector/${CONNECTOR}`, method: 'GET' });
    serve({ grants: GRANT_ROWS, blocked: [ANN, 3, ''] });
    expect((await fetchGrants({ kind: 'gateway' }))?.blocked).toEqual([ANN]);
    expect(calls.at(-1)?.url).toBe(`${API}/grants/gateway`);
    serve({ error: 'not found' }, 404);
    expect(await fetchGrants({ kind: 'skill', id: 'sk1ll000001' })).toBeNull();
    serve({ error: 'Only an admin sees who has it.' }, 403);
    await expect(fetchGrants({ kind: 'gateway' })).rejects.toThrow('Only an admin sees who has it.');
  });

  test('gives and takes back, with a policy only where the kind takes one, and reads the new list', async () => {
    serve({ grants: GRANT_ROWS });
    expect((await putGrant({ kind: 'memory', id: 'st0re000001' }, SALES)).grants).toHaveLength(2);
    expect(calls.at(-1)).toEqual({ url: `${API}/grants/memory/st0re000001/${SALES}`, method: 'PUT', body: { policy: {} } });
    await putGrant({ kind: 'connector', id: CONNECTOR }, LESS, { read: 'ask' });
    expect(calls.at(-1)?.body).toEqual({ policy: { read: 'ask' } });
    await putGrant({ kind: 'gateway' }, EVERYONE, { read: 'ask' });
    expect(calls.at(-1)).toEqual({ url: `${API}/grants/gateway/${EVERYONE}`, method: 'PUT', body: {} });
    await deleteGrant({ kind: 'skill', id: 'sk1ll000001' }, ANN);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/grants/skill/sk1ll000001/${ANN}`, method: 'DELETE' });
    serve({});
    await expect(deleteGrant({ kind: 'gateway' }, ANN)).rejects.toThrow('unexpected');
  });
});

describe('what one member can use', () => {
  const ITEMS = [
    { item: { kind: 'agent', id: 'agent000001' }, own: false, roles: [EVERYONE, 3], blocked: true },
    { item: { kind: 'gateway' }, own: true, roles: [], blocked: false },
    { item: { kind: 'station', id: 'x' }, own: true, roles: [], blocked: false },
    { item: { kind: 'skill' }, own: true, roles: [], blocked: false },
  ];
  const READ = [
    { item: { kind: 'agent', id: 'agent000001' }, own: false, roles: [EVERYONE], blocked: true },
    { item: { kind: 'gateway' }, own: true, roles: [], blocked: false },
  ];

  test('reads the items, and drops a row it cannot read', async () => {
    serve({ items: ITEMS });
    expect(await fetchMemberItems(ANN)).toEqual(READ as never);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/grants/members/${ANN}`, method: 'GET' });
    serve({ grants: [] });
    await expect(fetchMemberItems(ANN)).rejects.toThrow('unexpected');
  });

  test('turns one item on or off and reads the new list', async () => {
    serve({ items: ITEMS });
    expect(await setMemberItem(ANN, { kind: 'agent', id: 'agent000001' }, false)).toEqual(READ as never);
    expect(calls.at(-1)).toEqual({ url: `${API}/grants/members/${ANN}/agent/agent000001`, method: 'PUT', body: { on: false } });
    await setMemberItem(ANN, { kind: 'gateway' }, true);
    expect(calls.at(-1)).toEqual({ url: `${API}/grants/members/${ANN}/gateway`, method: 'PUT', body: { on: true } });
  });
});
