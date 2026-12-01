import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../src/db/schema.ts';
import { PGLITE_START_MS } from './pglite-db.ts';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

test('0037 forgets only the pictures WorkOS hosted, which no longer load, and keeps every other picture and uploaded avatar', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-workos-pictures-36-'));
  const after = mkdtempSync(join(tmpdir(), 'metro-workos-pictures-37-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 36);
    through(after, 37);
    await migrate(db, { migrationsFolder: before });
    const rows: [string, string | null, string | null][] = [
      ['user_01WORKOS', 'https://workoscdn.com/images/v1/shW92hQ0', null],
      ['user_01BOTH', 'https://workoscdn.com/images/v1/abc', 'data:image/png;base64,AAAA'],
      ['user_01GOOGLE', 'https://lh3.googleusercontent.com/a/xyz=s96-c', null],
      ['user_01LOOKALIKE', 'https://workoscdn.com.evil.example/x', null],
      ['user_01NONE', null, null],
    ];
    for (const [id, picture, avatar] of rows) await client.query("INSERT INTO users (id, picture, avatar, updated_at) VALUES ($1, $2, $3, 'x')", [id, picture, avatar]);
    await migrate(db, { migrationsFolder: after });
    const left = await client.query<{ id: string; picture: string | null; avatar: string | null }>('SELECT id, picture, avatar FROM users ORDER BY id');
    expect(left.rows).toEqual([
      { id: 'user_01BOTH', picture: null, avatar: 'data:image/png;base64,AAAA' },
      { id: 'user_01GOOGLE', picture: 'https://lh3.googleusercontent.com/a/xyz=s96-c', avatar: null },
      { id: 'user_01LOOKALIKE', picture: 'https://workoscdn.com.evil.example/x', avatar: null },
      { id: 'user_01NONE', picture: null, avatar: null },
      { id: 'user_01WORKOS', picture: null, avatar: null },
    ]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
    rmSync(after, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
