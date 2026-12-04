import { describe, expect, test } from 'bun:test';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable, type PgColumn } from 'drizzle-orm/pg-core';
import * as connectorSchema from '@metro-labs/connectors/db/schema';
import * as apiSchema from '../src/db/schema.ts';
import { CASCADED, CLEARED, DELETED, REFUSED_WHILE_HELD, tableOf } from '../src/db/organization-deletion.ts';

type How = 'refused' | 'cleared' | 'cascaded' | 'deleted';

interface Found {
  table: PgTable;
  column: string;
  key: string;
}

const tables = [...new Set([...Object.values(apiSchema), ...Object.values(connectorSchema)].filter((value): value is PgTable => is(value, PgTable)))];

const keyOf = (column: PgColumn): string => `${tableOf(column)}.${column.name}`;

const namesOrganization = (column: string): boolean => column === 'owner' || column.includes('organization');

function cascades(table: PgTable, column: string): boolean {
  return getTableConfig(table).foreignKeys.some((fk) => {
    const ref = fk.reference();
    return fk.onDelete === 'cascade' && getTableConfig(ref.foreignTable).name === 'organizations' && ref.columns.some((c) => c.name === column);
  });
}

const handled = new Map<string, How>([
  [keyOf(REFUSED_WHILE_HELD), 'refused'],
  [keyOf(CLEARED), 'cleared'],
  ...CASCADED.map((column): [string, How] => [keyOf(column), 'cascaded']),
  ...DELETED.map((column): [string, How] => [keyOf(column), 'deleted']),
]);

const found: Found[] = tables.flatMap((table) => {
  const { name, columns } = getTableConfig(table);
  return columns.filter((column) => namesOrganization(column.name)).map((column) => ({ table, column: column.name, key: `${name}.${column.name}` }));
});

describe('deleting an organization forgets no table', () => {
  test('both schema modules are read, and some tables name an organization', () => {
    expect(tables.map((table) => getTableConfig(table).name)).toContain('organizations');
    expect(tables.map((table) => getTableConfig(table).name)).toContain('connectors');
    expect(found.length).toBeGreaterThan(20);
  });

  test('every owner or organization column is cascaded from organizations or handled by the deletion', () => {
    expect(found.filter((f) => !handled.has(f.key) && !cascades(f.table, f.column)).map((f) => f.key)).toEqual([]);
  });

  test('a column that cascades is listed too, so the page counts it, and a listed cascade really cascades', () => {
    expect(found.filter((f) => cascades(f.table, f.column) && handled.get(f.key) !== 'cascaded').map((f) => f.key)).toEqual([]);
    expect(CASCADED.filter((column) => !cascades(column.table, column.name)).map(keyOf)).toEqual([]);
  });

  test('every handled entry is a real column that names an organization, listed once', () => {
    expect([...handled.keys()].filter((key) => !found.some((f) => f.key === key))).toEqual([]);
    expect(handled.size).toBe(2 + CASCADED.length + DELETED.length);
  });
});
