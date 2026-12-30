import { afterEach, beforeEach, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { MemberItem } from '@metro-labs/client/api/grants';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { dropRole, grantsKey, keepGrants, keepMemberItem, keepRole, refreshGrants } from '../src/lib/people-queries.ts';
import { orgKey } from '../src/lib/queries.ts';

const AGENT = { kind: 'agent', id: 'agent000001' } as const;
const GATEWAY = { kind: 'gateway' } as const;
const row = (item: MemberItem['item'], own: boolean): MemberItem => ({ item, own, roles: [], blocked: false });
const ann = (): string[] => orgKey('grants', 'member', 'om_ann');

let client: QueryClient;

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  client = new QueryClient();
  client.setQueryData(ann(), [row(AGENT, false), row(GATEWAY, true)]);
});

afterEach(() => {
  client.clear();
});

test('a change of a role or on the page of an item makes the page of a member read again', () => {
  const role = { id: 'role_sales', name: 'Sales', builtin: null, members: ['om_ann'], createdAt: 1 };
  for (const change of [() => { keepRole(client, role); }, () => { dropRole(client, role.id); }, () => { keepGrants(client, AGENT, { grants: [], blocked: [] }); }]) {
    client.setQueryData(ann(), [row(AGENT, false)]);
    change();
    expect(client.getQueryData(ann())).toBeUndefined();
  }
});

test('one switch changes its own row only, and the page of that item reads again', () => {
  client.setQueryData(grantsKey(AGENT), { grants: [], blocked: [] });
  keepMemberItem(client, 'om_ann', AGENT, [row(AGENT, true), row(GATEWAY, false)]);
  expect(client.getQueryData<MemberItem[]>(ann())).toEqual([row(GATEWAY, true), row(AGENT, true)]);
  expect(client.getQueryData(grantsKey(AGENT))).toBeUndefined();
});

test('a member whose role changes or who leaves is read again on every page', async () => {
  client.setQueryData(grantsKey(AGENT), { grants: [], blocked: [] });
  await refreshGrants(client);
  expect([client.getQueryData(ann()), client.getQueryData(grantsKey(AGENT))]).toEqual([undefined, undefined]);
});
