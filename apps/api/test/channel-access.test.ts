import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { ONE_AGENT_OUTSIDE } from '../src/chats/channel.ts';
import { ALICE, BOB, channels, EMMA, NOVA, THEO, words, type Answer, type Channels } from './channel-fixture.ts';
import { TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const SESSION = 'b1f0c2d4-1111-4222-8333-444455556666';
const SAVE = '/api/agents/sessions/save';
const CHATS = '/api/agents/chats/';
const SECRET = 'the plan nobody else may read';

interface Place {
  chat: string;
  other: string;
  message: string;
  file: string;
  run: string;
}

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

const ASKS: Record<string, (at: Place) => Record<string, unknown>> = {
  reply: ({ message }) => ({ message, reply: words('An answer') }),
  post: ({ message }) => ({ id: 'post0000001', after: message, reply: words('More') }),
  title: () => ({ title: 'A new name' }),
  workers: () => ({ running: true }),
  worker: () => ({ worker: 'worker00001', title: 'Look', task: 'Look at it', choice: 'some-model', startedAt: 1, running: true, reply: words('Looking') }),
  tags: () => ({ status: 'Done' }),
  session: () => ({ session: SESSION }),
  'session/read': () => ({}),
  history: () => ({}),
  run: ({ run }) => ({ run, alive: true }),
  file: ({ file }) => ({ file }),
  notes: () => ({ add: 'A line' }),
  browser: () => ({ by: ALICE }),
  'sessions/list': () => ({ by: ALICE }),
  'sessions/read': ({ chat }) => ({ by: ALICE, target: chat }),
  'sessions/send': ({ other }) => ({ by: ALICE, target: other, text: 'From the other chat' }),
};

const ask = (agent: string, name: string, at: Place): Promise<Answer> => on.signed(agent, `${CHATS}${name}`, { chat: at.chat, ...ASKS[name]?.(at) });

const saved = async (agent: string, chat: string): Promise<unknown> => ((await on.signed(agent, SAVE, { files: [{ path: `${SESSION}.jsonl`, size: 0, kind: 'chat', chat }] })).body.files as unknown[])[0];

const change = (chat: string, body: Record<string, unknown>, role: 'admin' | 'member' = 'member'): Promise<Answer> => on.api('PATCH', `/api/chats/${chat}`, body, ALICE, role);

async function answered(text = 'Hello Emma', extra: Record<string, unknown> = {}): Promise<{ chat: string; message: string }> {
  const { chat, message } = await on.start(text, extra);
  await on.signed(EMMA, `${CHATS}reply`, { chat, message, reply: words('Hello') });
  return { chat, message };
}

async function place(agents: readonly string[] = [EMMA, NOVA]): Promise<Place> {
  const { chat } = await answered(SECRET, { project: 'Metro' });
  const other = (await answered('The other chat', { project: 'Metro' })).chat;
  for (const one of [chat, other]) expect((await change(one, { agents })).status).toBe(200);
  await on.quiet();
  const sent = (await on.write(chat, SECRET, ALICE, { files: [{ name: 'plan.pdf', type: 'application/pdf', size: 10 }] })).body.message as { id: string; files: { id: string }[] };
  const run = (await on.runs(agents.length)).find((call) => call.agent === agents.at(-1))?.run ?? '';
  const named = (await on.write(chat, '@Emma @Nova @Theo well?')).body.message as { id: string };
  await on.quiet();
  return { chat, other, message: named.id, file: sent.files[0]?.id ?? '', run };
}

async function kept(): Promise<string> {
  const query = `SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'chat' ORDER BY 1`;
  const tables = (await on.held.client.query<{ name: string }>(query)).rows.map((row) => row.name);
  expect(tables).toContain('chat_agents');
  const all: unknown[] = [];
  for (const table of ['chats', 'agent_sessions', ...tables]) all.push([table, (await on.held.client.query(`SELECT * FROM ${table} ORDER BY 1, 2`)).rows]);
  return JSON.stringify(all);
}

async function refusedEverywhere(agent: string, at: Place, status = 404): Promise<void> {
  const before = await kept();
  for (const name of Object.keys(ASKS)) {
    const answer = await ask(agent, name, at);
    expect({ name, status: answer.status }).toEqual({ name, status });
    expect(Object.keys(answer.body).filter((key) => key !== 'code')).toEqual(['error']);
  }
  expect(await kept()).toBe(before);
}

function pathsInSource(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => [...readFileSync(join(folder, file), 'utf8').matchAll(/'\/api\/agents\/chats\/([a-z/-]+)'/g)].map((found) => found[1] ?? ''));
}

describe('what an agent may ask of a chat', () => {
  test('every path an agent calls has a case here', () => {
    expect([...new Set(pathsInSource(join(import.meta.dir, '..', 'src')))].sort()).toEqual(Object.keys(ASKS).sort());
  });

  test('an agent of the chat is served on every path, and what it writes is its own', async () => {
    const at = await place();
    for (const name of Object.keys(ASKS)) expect({ name, status: (await on.signed(NOVA, `${CHATS}${name}`, { agent: EMMA, chat: at.chat, ...ASKS[name]?.(at) })).status }).toEqual({ name, status: 200 });
    expect(await saved(NOVA, at.chat)).toEqual({ path: `${SESSION}.jsonl`, size: 0 });
    const mine = (await on.rows(at.chat)).filter((row) => row.role === 'assistant').slice(1);
    expect(mine.map((row) => row.agent)).toEqual([NOVA, NOVA]);
    const { rows } = await on.held.db.execute(sql`SELECT agent, session, workers_until IS NOT NULL AS works FROM chat_agents WHERE chat = ${at.chat} ORDER BY agent`);
    expect(rows).toEqual([{ agent: EMMA, session: null, works: false }, { agent: NOVA, session: SESSION, works: true }]);
    expect((await on.signed(NOVA, `${CHATS}notes`, { chat: at.chat })).body).toMatchObject({ by: 'Nova' });
    expect((await on.signed(EMMA, `${CHATS}post`, { chat: at.chat, id: 'post0000001', after: at.message, reply: words('Not mine') })).status).toBe(409);
    expect((await on.signed(EMMA, `${CHATS}session/read`, { chat: at.chat })).body).toMatchObject({ session: null });
  });

  test('an agent that was never in the chat is refused on every path', async () => {
    const at = await place();
    await refusedEverywhere(THEO, at);
    expect(await saved(THEO, at.chat)).toEqual({ path: `${SESSION}.jsonl`, refused: 'no such chat for this agent' });
  });

  test('an agent taken out of the chat is refused on every path, also with the run it was given', async () => {
    const at = await place([EMMA, NOVA, THEO]);
    expect((await ask(THEO, 'run', at)).status).toBe(200);
    expect((await change(at.chat, { agents: [EMMA, NOVA] })).status).toBe(200);
    await on.quiet();
    await refusedEverywhere(THEO, at);
    expect(await saved(THEO, at.chat)).toEqual({ path: `${SESSION}.jsonl`, refused: 'no such chat for this agent' });
  });

  test('an agent that moved to another organization is refused on every path, with its old key and with a new one', async () => {
    const at = await place();
    await on.held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_STRANGER}, 'stranger', 'now', 'now')`);
    await on.held.db.execute(sql`UPDATE agents SET owner = ${TEST_STRANGER} WHERE id = ${NOVA}`);
    await refusedEverywhere(NOVA, at, 401);
    await on.enroll(NOVA, TEST_STRANGER);
    await refusedEverywhere(NOVA, at);
  });

  test('nobody is served on a chat that was deleted', async () => {
    const at = await place();
    expect((await on.api('DELETE', `/api/chats/${at.chat}`)).status).toBe(200);
    await on.quiet();
    for (const agent of [EMMA, NOVA]) await refusedEverywhere(agent, at);
  });
});

describe('a person who may not use one of the agents', () => {
  test('sees nothing of the chat, gets no run and no work done in the name of that person', async () => {
    const at = await place();
    expect((await change(at.chat, { members: [BOB] })).status).toBe(200);
    expect((await on.write(at.chat, 'Bob is here', BOB)).status).toBe(200);
    await on.quiet();
    const before = on.boxes.calls.length;
    await on.held.db.execute(sql`DELETE FROM item_grants WHERE agent = ${NOVA}`);
    await on.held.db.execute(sql`UPDATE chat_agents SET run = NULL, run_seq = NULL, run_for = NULL, wake_at = ${on.clock.now} WHERE chat = ${at.chat}`);
    on.dispatch.wake();
    await on.quiet();
    expect(on.boxes.calls.length).toBe(before);
    for (const [method, path] of [['GET', ''], ['GET', '/notes'], ['POST', '/stop']] as const) expect((await on.api(method, `/api/chats/${at.chat}${path}`, undefined, BOB)).status).toBe(404);
    expect((await on.write(at.chat, 'And again', BOB)).status).toBe(404);
    for (const agent of [EMMA, NOVA]) {
      expect((await on.signed(agent, `${CHATS}browser`, { chat: at.chat, by: BOB })).body).toEqual({ allowed: false });
      for (const target of [at.chat, at.other]) expect((await on.signed(agent, `${CHATS}sessions/read`, { chat: at.chat, by: BOB, target })).status).toBe(404);
      expect((await on.signed(agent, `${CHATS}sessions/list`, { chat: at.chat, by: BOB })).body.chats).toEqual([]);
      expect((await on.signed(agent, `${CHATS}sessions/send`, { chat: at.chat, by: BOB, target: at.other, text: 'As Bob' })).status).toBe(404);
    }
  });
});

describe('a guest or a public link and a second agent', () => {
  const guests = { guests: [{ email: 'gina@elsewhere.example', access: 'read' }] };
  const outside: [string, Record<string, unknown>][] = [['a guest', guests], ['a public link', { public: true }]];

  test.each(outside)('%s first: no agent can be added, and none is served that was not added', async (_what, open) => {
    const { chat, message } = await answered();
    expect((await change(chat, open, 'admin')).status).toBe(200);
    expect(await change(chat, { agents: [EMMA, NOVA] }, 'admin')).toEqual({ status: 409, body: { error: ONE_AGENT_OUTSIDE } });
    await refusedEverywhere(NOVA, { chat, other: chat, message, file: 'file0000001', run: 'run00000001' });
  });

  test.each(outside)('%s second: refused, and both at the same time leave one of them', async (_what, open) => {
    const { chat } = await answered();
    expect((await change(chat, { agents: [EMMA, NOVA] })).status).toBe(200);
    expect(await change(chat, open, 'admin')).toEqual({ status: 409, body: { error: ONE_AGENT_OUTSIDE } });
    for (const swap of [false, true]) {
      const both = (await answered()).chat;
      const asks = [() => change(both, open, 'admin'), () => change(both, { agents: [EMMA, NOVA] })];
      const answers = await Promise.all((swap ? asks.reverse() : asks).map((one) => one()));
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    }
  });
});
