import { afterEach, describe, expect, test } from 'bun:test';
import { claimRuns, RUNS_LIVE_MAX, stopRuns } from '../src/db/chat-runs.js';
import { appendMessage, ChatStopped, replaceReply, replyOf } from '../src/db/chats.js';
import { chatAgents } from '../src/db/schema.js';
import { postgresFixture, TEST_DATABASE_URL } from './connector-postgres-fixture.js';

const ORG = 'org_01CHATAGENTS00';
const CHAT = 'chat0000001';
const ASKED = 'msg00000001';
const LIMIT_MS = 30_000;

type Held = Awaited<ReturnType<typeof postgresFixture>>;
let held: Held | undefined;
afterEach(async () => {
  await held?.close();
  held = undefined;
});

const agentId = (index: number): string => `agent${String(index).padStart(6, '0')}`;

async function world(last: number, agents = 1): Promise<Held> {
  if (TEST_DATABASE_URL === undefined) throw new Error('disposable PostgreSQL required');
  const made = (held = await postgresFixture(TEST_DATABASE_URL, last));
  await made.one`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${ORG}, 'rooms', 'now', 'now')`;
  for (let index = 1; index <= agents; index += 1) await made.one`INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES (${agentId(index)}, ${ORG}, 'box', ${`${agentId(index)}.example`}, 'now', ${agentId(index)})`;
  await made.one`INSERT INTO chats (id, owner, agent, created_by, title, shared, created_at, updated_at, session) VALUES (${CHAT}, ${ORG}, ${agentId(1)}, 'user_01ANA', 'x', 'private', 5, 9, 'first')`;
  await made.one`INSERT INTO chat_messages (id, chat, seq, role, author, body, at) VALUES (${ASKED}, ${CHAT}, 1, 'user', 'user_01ANA', 'sealed', 1)`;
  return made;
}

const before = (id: string, seq: number, sql: Held['one'] | Parameters<Parameters<Held['two']['begin']>[0]>[0]) =>
  sql`INSERT INTO chat_messages (id, chat, seq, role, reply_to, body, at) VALUES (${id}, ${CHAT}, ${seq}, 'assistant', ${ASKED}, 'from the release before', 2)`;

const reply = (id: string) => ({ id, chat: CHAT, role: 'assistant' as const, author: null, replyTo: ASKED, answeredBy: null, body: 'from this release', at: 3, agent: agentId(1), forUser: 'user_01ANA' });

describe.skipIf(TEST_DATABASE_URL === undefined)('channels on PostgreSQL', () => {
  test('0086 neither blocks nor deadlocks a chat that is being written, and keeps what is written meanwhile', async () => {
    const { one, two, migrate, waiting } = await world(85);
    let moving: Promise<void> | undefined;
    await two.begin(async (tx) => {
      await tx`SELECT id FROM chat_messages WHERE chat = ${CHAT}`;
      moving = migrate(86, 86);
      moving.catch(() => undefined);
      await waiting('one');
      await tx`UPDATE chats SET session = 'later' WHERE id = ${CHAT}`;
    });
    await moving;
    expect([...(await one`SELECT agent, session FROM chat_agents`)]).toEqual([{ agent: agentId(1), session: 'later' }]);
    expect([...(await one`SELECT relname FROM pg_index JOIN pg_class ON pg_class.oid = indexrelid WHERE indrelid = 'chat_messages'::regclass AND relname LIKE 'chat_messages_reply%' AND indisvalid AND indisunique`)]).toEqual([{ relname: 'chat_messages_reply_agent_idx' }]);
  }, LIMIT_MS);

  test('0086 can run again when it stopped after its first part', async () => {
    const { one, migrate } = await world(85);
    await migrate(86, 86);
    await one`DROP INDEX chat_messages_reply_agent_idx`;
    await one`CREATE UNIQUE INDEX chat_messages_reply_idx ON chat_messages (chat, reply_to)`;
    await one`UPDATE chat_agents SET cursor = 1`;
    await migrate(86, 86);
    expect([...(await one`SELECT agent, session, cursor FROM chat_agents`)]).toEqual([{ agent: agentId(1), session: 'first', cursor: 1 }]);
    expect([...(await one`SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname LIKE 'chat_messages_reply%'`)]).toEqual([{ indexname: 'chat_messages_reply_agent_idx' }]);
  }, LIMIT_MS);

  test('the release before and this one never keep two replies to one message, whichever writes first', async () => {
    const { db1, one, two, waiting } = await world(86);
    let second: Promise<unknown> = Promise.resolve();
    await two.begin(async (tx) => {
      await before('msg00000002', 2, tx);
      second = appendMessage(db1, reply('msg00000003')).catch((err: unknown) => err);
      await waiting('one');
    });
    expect(await second).toBeInstanceOf(Error);
    expect((await replyOf(db1, CHAT, ASKED, agentId(1)))?.id).toBe('msg00000002');
    await one`DELETE FROM chat_messages WHERE role = 'assistant'`;
    await appendMessage(db1, reply('msg00000004'));
    expect(await before('msg00000005', 3, one).then(() => 'kept', () => 'refused')).toBe('refused');
    expect([...(await one`SELECT id, agent FROM chat_messages WHERE role = 'assistant'`)]).toEqual([{ id: 'msg00000004', agent: agentId(1) }]);
  }, LIMIT_MS);

  test('a reply that is replaced while Stop all runs is refused', async () => {
    const { db1, db2, waiting } = await world(86);
    await appendMessage(db1, reply('msg00000002'));
    let late: Promise<unknown> = Promise.resolve();
    await db2.transaction(async (tx) => {
      await stopRuns(tx, CHAT);
      late = replaceReply(db1, { ...reply('msg00000002'), body: 'late' }, [ASKED], { after: 1 }).catch((err: unknown) => err);
      await waiting('one');
    });
    expect(await late).toBeInstanceOf(ChatStopped);
    expect((await replyOf(db1, CHAT, ASKED))?.body).toBe('from this release');
  }, LIMIT_MS);

  test('two servers that look for work at the same moment start at most ten agents of a chat', async () => {
    const { db1, db2, one } = await world(86, 40);
    await db1.insert(chatAgents).values(Array.from({ length: 39 }, (_, index) => ({ chat: CHAT, agent: agentId(index + 2), addedBy: 'user_01ANA', addedAt: 6 })));
    for (let round = 0; round < 10; round += 1) {
      await one`UPDATE chat_agents SET run = NULL, wake_at = 10`;
      const claimed = await Promise.all([claimRuns(db1, 20, 24), claimRuns(db2, 20, 24)]);
      expect(claimed.flat()).toHaveLength(RUNS_LIVE_MAX);
    }
  }, LIMIT_MS);
});
