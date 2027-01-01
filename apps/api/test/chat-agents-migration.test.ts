import { expect, test } from 'bun:test';
import { setAgents } from '../src/db/chat-agents.ts';
import { replyOf } from '../src/db/chats.ts';
import { emptyDb, PGLITE_START_MS, refused, rows } from './pglite-db.ts';

const ORG = 'org_01CHATAGENTS00';
const AGENT_ROW = "INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ($1, $2, 'box', $3, 'now', $3)";
const CHAT_ROW = "INSERT INTO chats (id, owner, agent, created_by, title, shared, created_at, updated_at, session, sessions, workers_until) VALUES ($1, $2, $3, 'user_01ANA', 'x', 'private', $4, 9, $5, $6, $7)";
const MESSAGE_ROW = "INSERT INTO chat_messages (id, chat, seq, role, author, reply_to, body, at) VALUES ($1, 'chat0000001', $2, $3, $4, $5, 'sealed', 1)";

test('0086 gives every chat its agent, keeps every message, and lets the release before go on writing', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(85);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'rooms', 'now', 'now')", [ORG]);
    for (const [id, host] of [['agent000001', 'one.example'], ['agent000002', 'two.example']]) await client.query(AGENT_ROW, [id, ORG, host]);
    await client.query(CHAT_ROW, ['chat0000001', ORG, 'agent000001', 5, 'claude-session', '{"codex":"codex-session"}', 77]);
    await client.query(CHAT_ROW, ['chat0000002', ORG, 'agent000002', 6, null, null, null]);
    for (const message of [
      ['msg00000001', 1, 'user', 'user_01ANA', null],
      ['msg00000002', 2, 'assistant', null, 'msg00000001'],
      ['msg00000003', 3, 'user', 'user_01ANA', null],
      ['msg00000004', 4, 'aside', 'user_01BEN', null],
    ]) await client.query(MESSAGE_ROW, message);
    const before = await client.query('SELECT id, seq, role, author, reply_to, body, at FROM chat_messages ORDER BY seq');

    await migrateTo(86);

    const kept = await client.query('SELECT chat, agent, added_by, added_at, cursor, session, sessions, workers_until, wake_at, run FROM chat_agents ORDER BY chat');
    expect(kept.rows).toEqual([
      { chat: 'chat0000001', agent: 'agent000001', added_by: 'user_01ANA', added_at: 5, cursor: 0, session: 'claude-session', sessions: '{"codex":"codex-session"}', workers_until: 77, wake_at: null, run: null },
      { chat: 'chat0000002', agent: 'agent000002', added_by: 'user_01ANA', added_at: 6, cursor: 0, session: null, sessions: null, workers_until: null, wake_at: null, run: null },
    ]);
    expect((await client.query('SELECT id, seq, role, author, reply_to, body, at FROM chat_messages ORDER BY seq')).rows).toEqual(before.rows);
    expect((await client.query('SELECT DISTINCT agent, for_user, asked FROM chat_messages')).rows).toEqual([{ agent: null, for_user: null, asked: null }]);
    expect((await client.query('SELECT DISTINCT budget, stopped_seq FROM chats')).rows).toEqual([{ budget: null, stopped_seq: 0 }]);

    await client.query(CHAT_ROW, ['chat0000003', ORG, 'agent000001', 7, null, null, null]);
    await client.query("UPDATE chats SET session = 'later', workers_until = 88 WHERE id = 'chat0000003'");
    await client.query("UPDATE chats SET title = 'renamed' WHERE id = 'chat0000001'");
    const written = await client.query('SELECT chat, session, workers_until FROM chat_agents ORDER BY chat');
    expect(written.rows).toEqual([
      { chat: 'chat0000001', session: 'claude-session', workers_until: 77 },
      { chat: 'chat0000002', session: null, workers_until: null },
      { chat: 'chat0000003', session: 'later', workers_until: 88 },
    ]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);

test('0086 allows one reply of each agent to a message and never two of the same agent', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(86);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'rooms', 'now', 'now')", [ORG]);
    await client.query(AGENT_ROW, ['agent000001', ORG, 'one.example']);
    await client.query(CHAT_ROW, ['chat0000001', ORG, 'agent000001', 5, null, null, null]);
    await client.query(MESSAGE_ROW, ['msg00000001', 1, 'user', 'user_01ANA', null]);
    const reply = "INSERT INTO chat_messages (id, chat, seq, role, reply_to, agent, body, at) VALUES ($1, 'chat0000001', $2, 'assistant', 'msg00000001', $3, 'x', 1)";
    await client.query(reply, ['msg00000002', 2, 'agent000001']);
    await client.query(reply, ['msg00000003', 3, 'agent000002']);
    expect(await refused(client, reply, ['msg00000004', 4, 'agent000002'])).toBe(true);
    expect(await refused(client, reply, ['msg00000005', 4, null])).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect(await rows(client, 'chat_agents')).toEqual([]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);

test('a reply from before 0086 is found by the agent that may still save it, and gets its name when a second agent comes', async () => {
  const { client, db, migrateTo } = emptyDb();
  try {
    await migrateTo(85);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'rooms', 'now', 'now')", [ORG]);
    for (const [id, host] of [['agent000001', 'one.example'], ['agent000002', 'two.example']]) await client.query(AGENT_ROW, [id, ORG, host]);
    await client.query(CHAT_ROW, ['chat0000001', ORG, 'agent000001', 5, null, null, null]);
    await client.query(MESSAGE_ROW, ['msg00000001', 1, 'user', 'user_01ANA', null]);
    await client.query(MESSAGE_ROW, ['msg00000002', 2, 'assistant', null, 'msg00000001']);
    await migrateTo();
    expect(await replyOf(db, 'chat0000001', 'msg00000001', 'agent000001')).toMatchObject({ id: 'msg00000002', agent: null });
    await db.transaction((tx) => setAgents(tx, 'chat0000001', ['agent000001', 'agent000002'], 'user_01ANA', 9));
    expect(await replyOf(db, 'chat0000001', 'msg00000001', 'agent000001')).toMatchObject({ id: 'msg00000002', agent: 'agent000001' });
    expect(await replyOf(db, 'chat0000001', 'msg00000001', 'agent000002')).toBeNull();
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
