import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { TEST_OWNER } from './identity-helper.ts';
import { ALICE, BOB, channels, EMMA, NOVA, THEO, words, type Answer, type BoxCall, type Channels, type Row } from './channel-fixture.ts';
import { openAgents } from './everyone-fixture.ts';
import { addAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const RUN = '/api/agents/chats/run';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

async function channel(agents: readonly string[] = [EMMA, NOVA, THEO]): Promise<string> {
  const { chat, message } = await on.start('Hello Emma', { members: [BOB] });
  await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello') });
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents })).status).toBe(200);
  await on.quiet();
  expect(on.boxes.calls).toEqual([]);
  return chat;
}

const end = (call: BoxCall | undefined, chat: string, what: Record<string, unknown>): Promise<Answer> => on.signed(call?.agent ?? '', RUN, { chat, run: call?.run, ...what });

const said = (rows: readonly Row[]): string[] => rows.filter((row) => row.role === 'assistant').map((row) => `${row.agent ?? ''}: ${row.reply?.parts[0]?.text ?? ''}`);

const of = (agent: string): BoxCall[] => on.boxes.calls.filter((call) => call.agent === agent);

async function crowdOf(size: number): Promise<string[]> {
  const crowd = Array.from({ length: size }, (_, at) => `crowd0000${String(at).padStart(2, '0')}`);
  for (const agent of crowd) {
    await addAgent(on.held.db, agent, TEST_OWNER, `${agent}.box.test`);
    await on.enroll(agent, TEST_OWNER);
  }
  await on.held.db.execute(sql`UPDATE agents SET name = id WHERE name IS NULL`);
  await openAgents(on.held.db);
  return crowd;
}

const agentsOf = async (chat: string): Promise<{ id: string; read: number; working: boolean }[]> => ((await on.api('GET', `/api/chats/${chat}`)).body.channel as { agents: { id: string; read: number; working: boolean }[] }).agents;

async function spend(chat: string, micros: number | null, output = 0): Promise<void> {
  await on.held.db.execute(sql`INSERT INTO model_calls (id, owner, agent, origin, lane, kind, model, attempt, outcome, status, input_tokens, output_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, cost_micros, ms, at, chat) VALUES (${`call${String(Math.random()).slice(2, 9)}`}, ${TEST_OWNER}, ${EMMA}, 'box', 'main', 'messages', 'some-model', 0, 'ok', 200, 0, ${output}, 0, 0, 0, ${micros}, 1, ${on.clock.now}, ${chat})`);
}

describe('who hears a message in a chat with several agents', () => {
  test('a message that names nobody asks no agent for an answer and gives every agent one run, for its writer', async () => {
    const chat = await channel();
    const sent = await on.write(chat, 'What do you think?', BOB);
    expect(sent.body.sends).toEqual([]);
    const calls = await on.runs(3);
    expect(calls.map((call) => call.agent).sort()).toEqual([EMMA, NOVA, THEO]);
    for (const call of calls) {
      expect(call).toMatchObject({ path: '/api/chat/turns', user: BOB, token: { sub: BOB, use: 'run', agents: [call.agent], role: 'member' } });
      expect(call.ticket).toMatchObject({ act: 'run', agent: call.agent, chat, user: BOB, author: BOB, name: 'Bob' });
      expect(call.text).toContain('[pass]');
      expect(call.context.at(-1)).toMatchObject({ name: 'Bob', text: 'What do you think?', kind: 'heard' });
    }
    expect((await agentsOf(chat)).every((agent) => agent.working)).toBe(true);
  });

  test('a message that names one agent gives that agent its ticket and the others a run', async () => {
    const chat = await channel();
    const sent = await on.write(chat, '@Nova can you look?');
    const sends = sent.body.sends as { agent: string; ticket: string }[];
    expect(sends.map((send) => send.agent)).toEqual([NOVA]);
    expect(await on.ticket(sends[0]?.ticket)).toMatchObject({ act: 'send', agent: NOVA, user: ALICE });
    const calls = await on.runs(2);
    expect(calls.map((call) => call.agent).sort()).toEqual([EMMA, THEO]);
    expect(calls[0]?.context.at(-1)).toMatchObject({ kind: 'heard', to: 'Nova' });
  });

  test('a message that names 25 agents must be answered by all 25', async () => {
    const crowd = await crowdOf(25);
    const chat = await channel([EMMA, ...crowd]);
    const names = crowd.map((agent) => `@${agent}`).join(' ');
    const sent = await on.write(chat, `${names} one line each, please`);
    expect((sent.body.sends as { agent: string }[]).map((send) => send.agent)).toEqual(crowd);
    expect((await on.runs(1)).map((call) => call.agent)).toEqual([EMMA]);
    const { id } = sent.body.message as { id: string };
    const last = crowd.at(-1) ?? '';
    expect((await on.signed(EMMA, '/api/agents/chats/reply', { chat, message: id, reply: words('Not asked') })).status).toBe(404);
    expect((await on.api('POST', `/api/chats/${chat}/messages/${id}/ticket`, { agent: last })).status).toBe(200);
  });

  test('all pass: nothing is posted, every agent has read it and nobody is woken again', async () => {
    const chat = await channel();
    await on.write(chat, 'Noted, thanks.');
    for (const call of [...(await on.runs(3))]) expect((await end(call, chat, { pass: true })).body).toEqual({ outcome: 'done' });
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(3);
    const rows = await on.rows(chat);
    expect(said(rows)).toEqual([`${EMMA}: Hello`]);
    const top = rows.at(-1)?.seq;
    expect(await agentsOf(chat)).toEqual([EMMA, NOVA, THEO].map((id) => ({ id, read: top, working: false })) as never);
  });

  test('one speaks and one passes: the words are posted once under the agent that wrote them, and wake the other without asking it', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'Which day suits us?');
    await on.runs(2);
    expect((await end(of(NOVA)[0], chat, { pass: true })).status).toBe(200);
    expect((await end(of(EMMA)[0], chat, { reply: words('Tuesday, @Nova will agree') })).body).toEqual({ outcome: 'posted' });
    await on.runs(3);
    expect(said(await on.rows(chat))).toEqual([`${EMMA}: Hello`, `${EMMA}: Tuesday, @Nova will agree`]);
    const next = of(NOVA)[1];
    expect(next?.ticket).toMatchObject({ act: 'run', user: ALICE });
    expect(next?.context).toEqual([{ name: 'Emma', email: null, text: 'Tuesday, @Nova will agree', kind: 'agent' }] as never);
    expect((await end(next, chat, { pass: true })).status).toBe(200);
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(3);
  });

  test('two draft the same answer: the second is held, shown the first and dropped', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'What is 2 + 2?');
    await on.runs(2);
    await end(of(EMMA)[0], chat, { reply: words('It is 4') });
    const held = await end(of(NOVA)[0], chat, { reply: words('It is 4') });
    expect(held.body.outcome).toBe('recheck');
    const { text, context } = held.body.recheck as { text: string; context: string };
    expect(text).toContain('[post]');
    expect(JSON.parse(context)).toEqual([{ name: 'Emma', email: null, text: 'It is 4', kind: 'agent' }]);
    expect((await end(of(NOVA)[0], chat, { pass: true })).body).toEqual({ outcome: 'done' });
    await on.quiet();
    expect(said(await on.rows(chat))).toEqual([`${EMMA}: Hello`, `${EMMA}: It is 4`]);
    expect(on.boxes.calls).toHaveLength(2);
  });

  test('a held answer is asked about twice at most, then it is posted', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'Ideas?');
    await on.runs(2);
    const outcomes: unknown[] = [];
    for (const more of ['One more thing', 'And another', 'And a last one']) {
      await on.write(chat, more);
      outcomes.push((await end(of(NOVA)[0], chat, { reply: words('My idea') })).body.outcome);
    }
    expect(outcomes).toEqual(['recheck', 'recheck', 'posted']);
  });

  test('many messages while an agent works make one more run with all of them', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'First');
    await on.runs(2);
    for (const text of ['Second', 'Third', 'Fourth']) await on.write(chat, text, BOB);
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(2);
    await end(of(NOVA)[0], chat, { pass: true });
    await on.runs(3);
    expect(of(NOVA)[1]?.context.map((item) => item.text)).toEqual(['Second', 'Third', 'Fourth']);
    expect(of(NOVA)[1]?.user).toBe(BOB);
  });
});

describe('a run that is lost', () => {
  test('is given again after its time, and what the lost one sends late is refused', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'Are you there?');
    await on.runs(2);
    const lost = of(NOVA)[0];
    await end(of(EMMA)[0], chat, { pass: true });
    expect((await end(lost, chat, { alive: true })).body).toEqual({ alive: true });
    on.clock.now += 4 * 60_000;
    on.dispatch.wake();
    await on.runs(3);
    const again = of(NOVA)[1];
    expect(again?.run).not.toBe(lost?.run);
    expect(again?.context).toEqual(lost?.context as never);
    expect((await end(lost, chat, { reply: words('Late') })).status).toBe(409);
    expect((await end(lost, chat, { alive: true })).status).toBe(409);
    expect((await end(again, chat, { reply: words('Here') })).body).toEqual({ outcome: 'posted' });
    expect((await end(again, chat, { reply: words('Here') })).body).toEqual({ outcome: 'posted' });
    expect(said(await on.rows(chat))).toEqual([`${EMMA}: Hello`, `${NOVA}: Here`]);
  });

  test('a busy server is asked again soon, a server that does not answer later', async () => {
    const chat = await channel([EMMA, NOVA]);
    on.boxes.status = (call) => (call.agent === EMMA ? 409 : 503);
    await on.write(chat, 'Hello?');
    await on.runs(2);
    on.clock.now += 20_000;
    on.dispatch.wake();
    await on.runs(3);
    expect(of(EMMA)).toHaveLength(2);
    on.clock.now += 2 * 60_000;
    on.dispatch.wake();
    await on.runs(5);
    expect(of(NOVA)).toHaveLength(2);
  });

  test('fails three times, then the agent goes on with what comes next', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'This breaks Nova');
    await on.runs(2);
    await end(of(EMMA)[0], chat, { pass: true });
    for (const count of [1, 2, 3]) {
      expect((await end(of(NOVA)[count - 1], chat, { failed: true })).status).toBe(200);
      on.clock.now += 60_000;
      on.dispatch.wake();
      await on.quiet();
    }
    expect(of(NOVA)).toHaveLength(3);
    await on.write(chat, 'Something else');
    await on.runs(6);
    expect(of(NOVA)[3]?.context.map((item) => item.text)).toEqual(['Something else']);
  });
});

describe('Stop all, the budget and who may', () => {
  test('Stop all ends every run on every server, refuses what comes late and waits for a person', async () => {
    const chat = await channel();
    await on.write(chat, 'Start the big work');
    const started = [...(await on.runs(3))];
    expect((await on.api('POST', `/api/chats/${chat}/stop`, undefined, BOB)).status).toBe(200);
    const calls = await on.runs(6);
    const stops = calls.slice(3);
    expect(stops.map((call) => call.agent).sort()).toEqual([EMMA, NOVA, THEO]);
    for (const stop of stops) expect(stop).toMatchObject({ path: '/api/chat/live/stop', body: { all: true }, token: { sub: BOB, use: 'run' }, ticket: { act: 'view', user: BOB } });
    for (const call of started) expect((await end(call, chat, { reply: words('Too late') })).status).toBe(409);
    on.clock.now += DAY / 2;
    on.dispatch.wake();
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(6);
    expect(said(await on.rows(chat))).toEqual([`${EMMA}: Hello`]);
    await on.write(chat, 'Go on, only the small part');
    await on.runs(9);
    expect(of(NOVA).at(-1)?.context.at(-1)?.text).toBe('Go on, only the small part');
  });

  test('a spent budget holds the runs, never the answer to a person, and more budget lets them go', async () => {
    const chat = await channel([EMMA, NOVA]);
    expect((await on.api('PATCH', `/api/chats/${chat}`, { budget: 1 })).status).toBe(200);
    await spend(chat, 600_000);
    await spend(chat, null, 40_000);
    const sent = await on.write(chat, '@Nova is it done?');
    expect((sent.body.sends as { agent: string }[]).map((send) => send.agent)).toEqual([NOVA]);
    await on.quiet();
    expect(on.boxes.calls).toEqual([]);
    expect((await on.api('GET', `/api/chats/${chat}`)).body.channel).toMatchObject({ budget: { limit: 1, spent: 1.2, estimated: true, own: true } });
    await on.api('PATCH', `/api/chats/${chat}`, { budget: 2 });
    expect((await on.runs(1)).map((call) => call.agent)).toEqual([EMMA]);
  });

  test('when many agents wait just under the budget, ten start at most, the rest waits once it is spent, and a person is still answered', async () => {
    const chat = await channel([EMMA, NOVA, ...(await crowdOf(25))]);
    await on.api('PATCH', `/api/chats/${chat}`, { budget: 1 });
    await spend(chat, 999_999);
    await on.write(chat, 'Everyone?');
    for (let again = 0; again < 5; again += 1) on.dispatch.wake();
    const started = [...(await on.runs(10))];
    expect(started).toHaveLength(10);
    for (const _ of started) await spend(chat, 50_000);
    await Promise.all(started.map((call) => end(call, chat, { pass: true })));
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(10);
    const { rows: waiting } = await on.held.db.execute(sql`SELECT agent FROM chat_agents WHERE chat = ${chat} AND run IS NULL AND wake_at > ${on.clock.now}`);
    expect(waiting).toHaveLength(17);
    const { message, sends } = (await on.write(chat, '@Nova and you?')).body as { message: { id: string }; sends: { agent: string }[] };
    expect(sends.map((send) => send.agent)).toEqual([NOVA]);
    expect((await on.signed(NOVA, '/api/agents/chats/reply', { chat, message: message.id, reply: words('Here I am') })).status).toBe(200);
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(10);
    await on.api('PATCH', `/api/chats/${chat}`, { budget: 5 });
    expect(await on.runs(20)).toHaveLength(20);
  });

  test('an agent the writer may not use any more gets no run, and an agent taken out of the chat is stopped and refused', async () => {
    const chat = await channel();
    await on.write(chat, 'Round one');
    await on.runs(3);
    const nova = of(NOVA)[0];
    expect((await on.api('PATCH', `/api/chats/${chat}`, { agents: [EMMA, THEO] })).status).toBe(200);
    await on.runs(4);
    expect(on.boxes.calls[3]).toMatchObject({ agent: NOVA, path: '/api/chat/live/stop' });
    expect((await end(nova, chat, { reply: words('Still here') })).status).toBe(404);
    for (const agent of [EMMA, THEO]) await end(of(agent)[0], chat, { pass: true });
    await on.held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${BOB}`);
    await on.quiet();
    await on.held.db.execute(sql`UPDATE chat_agents SET cursor = 0, wake_at = ${on.clock.now} WHERE agent = ${THEO}`);
    await on.held.db.execute(sql`UPDATE chat_messages SET author = ${BOB} WHERE author = ${ALICE}`);
    on.dispatch.wake();
    await on.quiet();
    expect(on.boxes.calls).toHaveLength(4);
  });

  test('another agent cannot end a run, and nobody reads a run without the chat', async () => {
    const chat = await channel([EMMA, NOVA]);
    await on.write(chat, 'Who?');
    await on.runs(2);
    expect((await on.signed(EMMA, RUN, { chat, run: of(NOVA)[0]?.run, reply: words('As Nova') })).status).toBe(409);
    expect((await on.signed(THEO, RUN, { chat, run: of(NOVA)[0]?.run, pass: true })).status).toBe(404);
    expect((await end(of(NOVA)[0], chat, {})).status).toBe(400);
  });

  test('at most ten agents of a chat work unasked at once, and a second chat is not held up by the first', async () => {
    const more = await crowdOf(30);
    const chat = await channel([EMMA, ...more]);
    await on.write(chat, 'Everyone?');
    await on.runs(10);
    expect(on.boxes.calls).toHaveLength(10);
    const other = await on.start('Second chat');
    await on.api('PATCH', `/api/chats/${other.chat}`, { agents: [EMMA, NOVA] });
    await on.write(other.chat, 'And here?');
    await on.runs(12);
    expect(on.boxes.calls.slice(10).map((call) => call.ticket?.chat)).toEqual([other.chat, other.chat]);
    await end(on.boxes.calls[0], chat, { pass: true });
    await on.runs(13);
    expect(on.boxes.calls[12]?.ticket?.chat).toBe(chat);
  });
});
