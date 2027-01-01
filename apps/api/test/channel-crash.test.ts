import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { AgentDispatch } from '../src/chats/dispatch.ts';
import { claimRuns, LEASE_FIRST_MS, LEASE_MS, startRun, type Claimed } from '../src/db/chat-runs.ts';
import { BOB, channels, EMMA, NOVA, words, type Answer, type BoxCall, type Channels } from './channel-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const RUN = '/api/agents/chats/run';
const REPLY = '/api/agents/chats/reply';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

async function channel(): Promise<string> {
  const { chat, message } = await on.start('Hello Emma', { members: [BOB] });
  await on.signed(EMMA, REPLY, { chat, message, reply: words('Hello') });
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents: [EMMA, NOVA] })).status).toBe(200);
  await on.quiet();
  return chat;
}

const end = (chat: string, run: string | undefined, what: Record<string, unknown>): Promise<Answer> => on.signed(NOVA, RUN, { chat, run, ...what });

const given = (): BoxCall[] => on.boxes.calls.filter((call) => call.agent === NOVA);

const said = async (chat: string): Promise<string[]> => (await on.rows(chat)).filter((row) => row.role === 'assistant').map((row) => `${row.agent ?? ''}: ${row.reply?.parts[0]?.text ?? ''}`);

const heard = (call: BoxCall | undefined): string[] => call?.context.map((item) => item.text) ?? [];

async function whileDown(work: () => Promise<void>): Promise<void> {
  const { wake } = on.dispatch;
  Object.assign(on.dispatch, { wake: () => undefined });
  await work();
  Object.assign(on.dispatch, { wake });
}

const restart = (): void => { new AgentDispatch(on.dispatch['deps']).wake(); };

async function claimed(): Promise<Claimed> {
  const mine = (await claimRuns(on.held.db, on.clock.now, 24)).find((one) => one.agent === NOVA);
  if (mine === undefined) throw new Error('Nova was not claimed');
  return mine;
}

describe('metro.box stops in the middle of a run', () => {
  for (const { when, started } of [
    { when: 'before the run knows its messages', started: false },
    { when: 'before the server of the agent hears of the run', started: true },
  ]) {
    test(`${when}: the agent gets every message after the restart, and answers once`, async () => {
      const chat = await channel();
      let lost: Claimed | null = null;
      await whileDown(async () => {
        await on.write(chat, 'First');
        lost = await claimed();
        if (started) expect(await startRun(on.held.db, lost, 3, BOB)).toBe(true);
        await on.write(chat, 'Second');
      });
      restart();
      await Bun.sleep(50);
      expect(given()).toEqual([]);
      on.clock.now += LEASE_FIRST_MS;
      restart();
      await on.runs(2);
      expect(given()).toHaveLength(1);
      expect(heard(given()[0]).slice(-2)).toEqual(['First', 'Second']);
      expect((await end(chat, (lost as Claimed | null)?.run, { reply: words('From the lost run') })).status).toBe(409);
      expect((await end(chat, given()[0]?.run, { reply: words('I read both') })).body).toEqual({ outcome: 'posted' });
      expect(await said(chat)).toEqual([`${EMMA}: Hello`, `${NOVA}: I read both`]);
    });
  }

  test('after the server of the agent heard of it: no second run starts, and the first one posts once', async () => {
    const chat = await channel();
    await on.write(chat, 'Are you there?');
    await on.runs(2);
    on.clock.now += LEASE_MS - 1;
    restart();
    await on.quiet();
    expect(given()).toHaveLength(1);
    const run = given()[0]?.run;
    expect((await end(chat, run, { reply: words('Yes') })).body).toEqual({ outcome: 'posted' });
    expect((await end(chat, run, { reply: words('Yes') })).body).toEqual({ outcome: 'posted' });
    on.clock.now += 10 * LEASE_MS;
    restart();
    await on.quiet();
    expect(given()).toHaveLength(1);
    expect(await said(chat)).toEqual([`${EMMA}: Hello`, `${NOVA}: Yes`]);
  });
});

describe('the server of an agent stops in the middle of a run', () => {
  test('the message is given again, and only the run that has it now may answer', async () => {
    const chat = await channel();
    await on.write(chat, 'Are you there?');
    await on.runs(2);
    on.clock.now += LEASE_MS;
    restart();
    await on.runs(4);
    expect(heard(given()[1])).toEqual(heard(given()[0]));
    expect((await end(chat, given()[0]?.run, { alive: true })).status).toBe(409);
    expect((await end(chat, given()[1]?.run, { reply: words('Back again') })).body).toEqual({ outcome: 'posted' });
    expect((await end(chat, given()[0]?.run, { reply: words('Too late') })).status).toBe(409);
    on.clock.now += LEASE_MS;
    restart();
    await on.quiet();
    expect(given()).toHaveLength(2);
    expect(await said(chat)).toEqual([`${EMMA}: Hello`, `${NOVA}: Back again`]);
  });
});
