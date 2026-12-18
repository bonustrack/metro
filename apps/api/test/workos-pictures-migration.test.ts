import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS } from './pglite-db.ts';


test('0037 forgets only the pictures WorkOS hosted, which no longer load, and keeps every other picture and uploaded avatar', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(36);
    const rows: [string, string | null, string | null][] = [
      ['user_01WORKOS', 'https://workoscdn.com/images/v1/shW92hQ0', null],
      ['user_01BOTH', 'https://workoscdn.com/images/v1/abc', 'data:image/png;base64,AAAA'],
      ['user_01GOOGLE', 'https://lh3.googleusercontent.com/a/xyz=s96-c', null],
      ['user_01LOOKALIKE', 'https://workoscdn.com.evil.example/x', null],
      ['user_01NONE', null, null],
    ];
    for (const [id, picture, avatar] of rows) await client.query("INSERT INTO users (id, picture, avatar, updated_at) VALUES ($1, $2, $3, 'x')", [id, picture, avatar]);
    await migrateTo(37);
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
  }
}, PGLITE_START_MS);
