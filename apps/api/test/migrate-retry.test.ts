import { describe, expect, test } from 'bun:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { cannotConnect, withConnectRetries } from '../src/db/migrate-retry.ts';

const coded = (message: string, code: string, cause?: unknown): Error => Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });

describe('the migrations try again only when the database cannot be reached', () => {
  test('a connection failure anywhere in the causes counts, a database error does not', () => {
    expect(cannotConnect(new Error('Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"', { cause: coded('write CONNECT_TIMEOUT us-east-5.pg.psdb.cloud:5432', 'CONNECT_TIMEOUT') }))).toBe(true);
    for (const code of ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'CONNECTION_CLOSED']) expect(cannotConnect(coded('x', code))).toBe(true);
    expect(cannotConnect(new Error('a', { cause: new Error('b', { cause: coded('c', 'ECONNREFUSED') }) }))).toBe(true);
    for (const code of ['42P01', '23505', '28P01', '3D000', 'connect_timeout']) expect(cannotConnect(new Error('Failed query', { cause: coded('x', code) }))).toBe(false);
    expect([cannotConnect(new Error('plain')), cannotConnect('CONNECT_TIMEOUT'), cannotConnect({ code: 'ECONNREFUSED' }), cannotConnect(null)]).toEqual([false, false, false, false]);
    let deep: Error = coded('bottom', 'CONNECT_TIMEOUT');
    for (let i = 0; i < 20; i += 1) deep = new Error(`level ${String(i)}`, { cause: deep });
    expect(cannotConnect(deep)).toBe(false);
  });

  test('it waits 5, 15 and 30 s between four tries, stops at the first success, and rethrows the last failure', async () => {
    const waits: number[] = [];
    const wait = (ms: number): Promise<void> => {
      waits.push(ms);
      return Promise.resolve();
    };
    let runs = 0;
    await withConnectRetries(() => {
      runs += 1;
      return runs < 3 ? Promise.reject(coded('down', 'CONNECT_TIMEOUT')) : Promise.resolve();
    }, wait);
    expect([runs, waits]).toEqual([3, [5_000, 15_000]]);
    waits.length = 0;
    runs = 0;
    const last = coded('still down', 'ECONNREFUSED');
    const failed = withConnectRetries(() => {
      runs += 1;
      return Promise.reject(runs === 4 ? last : coded('down', 'ECONNREFUSED'));
    }, wait);
    expect(failed).rejects.toBe(last);
    await failed.catch(() => undefined);
    expect([runs, waits]).toEqual([4, [5_000, 15_000, 30_000]]);
  });

  test('a database error fails at once, with no wait', async () => {
    const waits: number[] = [];
    let runs = 0;
    const broken = new Error('Failed query: ALTER TABLE', { cause: coded('relation does not exist', '42P01') });
    const failed = withConnectRetries(() => {
      runs += 1;
      return Promise.reject(broken);
    }, (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    expect(failed).rejects.toBe(broken);
    await failed.catch(() => undefined);
    expect([runs, waits]).toEqual([1, []]);
  });

  test('a real refused connection, as drizzle reports it, counts as one', async () => {
    const sql = postgres('postgres://metro@127.0.0.1:1/metro', { max: 1, connect_timeout: 2, onnotice: () => undefined });
    const err: unknown = await drizzle(sql).execute('select 1').then(() => null, (e: unknown) => e);
    await sql.end({ timeout: 1 });
    expect(err).toBeInstanceOf(Error);
    expect(cannotConnect(err)).toBe(true);
  });
});
