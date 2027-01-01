import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { mergeChatMessages } from '@metro-labs/core/chat-read';
import { ALICE, BOB, channels, EMMA, NOVA, THEO, words, type Answer, type BoxCall, type Channels, type Row } from './channel-fixture.ts';
import { bearer, request, TEST_OWNER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const RUN = '/api/agents/chats/run';
const STARTED = 'The agent already started on this message, so it stays in the chat.';
const UNSURE = "The agent's server did not say that it let go of this message, so it stays in the chat. Try again.";

const HELD = 200;
const NOT_HELD = 404;

let on: Channels;
let box: (call: BoxCall) => number | Promise<number>;

const asks = (): BoxCall[] => on.boxes.calls.filter((call) => call.path.endsWith('/events'));

beforeAll(async () => {
  on = await channels({
    agents: { [EMMA]: 'Emma', [NOVA]: 'Nova', [THEO]: 'Theo' },
    serve: async (call) => new Response('{}', { status: call.path.endsWith('/events') ? await box(call) : 200 }),
  });
}, PGLITE_START_MS);
beforeEach(async () => {
  await on.reset();
  box = () => NOT_HELD;
}, PGLITE_STEP_MS);
afterAll(() => on.close());

const answer = (chat: string, message: string, agent = EMMA, extra: Record<string, unknown> = {}): Promise<Answer> => on.signed(agent, '/api/agents/chats/reply', { chat, message, reply: words('Done'), ...extra });

async function talk(extra: Record<string, unknown> = {}): Promise<{ chat: string; first: string }> {
  const { chat, message } = await on.start('Hello Emma', { members: [BOB], ...extra });
  expect((await answer(chat, message)).status).toBe(200);
  return { chat, first: message };
}

async function channel(agents: readonly string[]): Promise<string> {
  const { chat } = await talk();
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents })).status).toBe(200);
  await on.quiet();
  return chat;
}

async function say(chat: string, text: string, who = ALICE): Promise<{ id: string; seq: number; at: number }> {
  on.clock.now += 60_000;
  const sent = await on.write(chat, text, who);
  expect(sent.status).toBe(200);
  const message = sent.body.message as { id: string; seq: number };
  return { id: message.id, seq: message.seq, at: on.clock.now };
}

const remove = (chat: string, message: string, who = ALICE): Promise<Answer> => on.api('DELETE', `/api/chats/${chat}/messages/${message}`, undefined, who);

async function removed(chat: string, message: string, who = ALICE): Promise<void> {
  expect(await remove(chat, message, who)).toEqual({ status: 200, body: { removed: true } });
  expect((await on.rows(chat)).map((row) => row.id)).not.toContain(message);
}

async function refused(chat: string, message: string, status: number, error: string, who = ALICE): Promise<void> {
  const before = await on.rows(chat);
  expect(await remove(chat, message, who)).toEqual({ status, body: { error } });
  expect(await on.rows(chat)).toEqual(before);
}

const updatedAt = async (chat: string): Promise<number> => ((await on.api('GET', `/api/chats/${chat}`)).body.chat as { updatedAt: number }).updatedAt;

const listed = async (who = ALICE): Promise<{ id: string; activity: string | null }[]> => (await on.api('GET', '/api/chats', undefined, who)).body.chats as { id: string; activity: string | null }[];

const setRun = (chat: string, agent: string, run: string | null, seq: number | null): Promise<unknown> => on.held.db.execute(sql`UPDATE chat_agents SET run = ${run}, run_seq = ${seq}, wake_at = ${run === null ? null : on.clock.now + 60_000} WHERE chat = ${chat} AND agent = ${agent}`);

describe('who can take back a message', () => {
  test('its author can, once the server of the agent says it does not hold it', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'Never mind');
    await removed(chat, id);
    expect(asks()).toHaveLength(1);
    expect(asks()[0]).toMatchObject({ agent: EMMA, path: `/api/chat/turns/${id}/events`, ticket: { act: 'watch', chat, agent: EMMA, user: ALICE }, body: { after: 0 } });
    expect(asks()[0]?.token).toEqual({ sub: ALICE, sid: `held_${id}`, org_id: TEST_OWNER, role: 'member', agents: [EMMA] });
    await refused(chat, id, 404, 'no such message');
  });

  test('nobody else can, and an unknown message, a reply and a message of another chat are not found', async () => {
    const { chat } = await talk();
    const other = await talk();
    const { id } = await say(chat, 'Mine');
    const elsewhere = await say(other.chat, 'Elsewhere');
    const reply = (await on.rows(chat)).find((row) => row.role === 'assistant')?.id ?? '';
    await refused(chat, id, 404, 'no such message', BOB);
    for (const wrong of ['nosuchmesag', reply, elsewhere.id]) await refused(chat, wrong, 404, 'no such message');
    expect((await on.rows(other.chat)).map((row) => row.id)).toContain(elsewhere.id);
    expect(asks()).toEqual([]);
  });

  test('a person who only reads the chat cannot, not even what they wrote before', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'From Bob', BOB);
    expect((await on.api('PATCH', `/api/chats/${chat}`, { readers: [BOB] })).status).toBe(200);
    expect((await remove(chat, id, BOB)).status).toBe(403);
    expect((await on.rows(chat)).map((row) => row.id)).toContain(id);
    expect(asks()).toEqual([]);
  });

  test('a message that came from another chat stays', async () => {
    const { chat } = await talk();
    const other = await talk();
    const { id } = await say(chat, 'From another chat');
    await on.held.db.execute(sql`UPDATE chat_messages SET from_chat = ${other.chat} WHERE id = ${id}`);
    await refused(chat, id, 404, 'no such message');
  });

  test('only DELETE is a method of a message', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'Waiting');
    for (const path of ['/api/chats', '/api/shared/chats']) for (const method of ['GET', 'POST', 'PATCH', 'PUT']) expect((await on.api(method, `${path}/${chat}/messages/${id}`, method === 'GET' ? undefined : {})).status).toBe(405);
  });
});

describe('a message an agent answered or reads stays', () => {
  test('an answered message, one answered along with another, and the first of a chat', async () => {
    const { chat, first } = await talk();
    const one = await say(chat, 'One');
    const two = await say(chat, 'Two');
    expect((await answer(chat, two.id, EMMA, { answers: [one.id] })).status).toBe(200);
    for (const id of [one.id, two.id, first]) await refused(chat, id, 409, STARTED);
    const waiting = await on.start('Nobody answered this yet');
    await refused(waiting.chat, waiting.message, 409, STARTED);
    expect(asks()).toEqual([]);
  });

  test('a message one of the two asked agents answered', async () => {
    const chat = await channel([EMMA, NOVA]);
    const { id } = await say(chat, '@Emma @Nova look');
    expect((await answer(chat, id, NOVA)).status).toBe(200);
    await refused(chat, id, 409, STARTED);
  });

  test('a reply that lands while the server is asked keeps the message', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'Quick one');
    box = async () => {
      expect((await answer(chat, id)).status).toBe(200);
      return NOT_HELD;
    };
    expect(await remove(chat, id)).toEqual({ status: 409, body: { error: STARTED } });
    expect((await on.rows(chat)).slice(-2)).toMatchObject([{ id }, { role: 'assistant', replyTo: id }]);
  });

  test('a run of another agent that reads the message keeps it until the run ends', async () => {
    const chat = await channel([EMMA, NOVA]);
    const { id } = await say(chat, '@Nova can you look?');
    const [run] = await on.runs(1);
    expect(run?.agent).toBe(EMMA);
    await refused(chat, id, 409, STARTED);
    expect(asks()).toEqual([]);
    expect((await on.signed(EMMA, RUN, { chat, run: run?.run, pass: true })).status).toBe(200);
    await removed(chat, id);
    expect(asks().map((call) => call.agent)).toEqual([NOVA]);
  });

  test('a run that has not said yet how far it reads keeps the message, one that began before it does not', async () => {
    const chat = await channel([EMMA, NOVA]);
    const { id, seq } = await say(chat, '@Emma @Nova look');
    await setRun(chat, EMMA, 'run00000001', null);
    await refused(chat, id, 409, STARTED);
    await setRun(chat, EMMA, 'run00000001', seq);
    await refused(chat, id, 409, STARTED);
    await setRun(chat, EMMA, 'run00000001', seq - 1);
    await removed(chat, id);
  });
});

describe('a DELETE that did not go through the server of the agent first', () => {
  test('is refused while the server holds the message, and while it cannot tell', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'At work');
    box = () => HELD;
    await refused(chat, id, 409, STARTED);
    for (const status of [401, 403, 500, 502]) {
      box = () => status;
      await refused(chat, id, 503, UNSURE);
    }
    box = () => Promise.reject(new Error('down'));
    await refused(chat, id, 503, UNSURE);
    box = () => NOT_HELD;
    await removed(chat, id);
  });

  test('asks every agent the message names, and one that holds it is enough', async () => {
    const chat = await channel([EMMA, NOVA]);
    const { id } = await say(chat, '@Emma @Nova look');
    box = ({ agent }) => (agent === NOVA ? HELD : 502);
    await refused(chat, id, 409, STARTED);
    expect(asks().map((call) => call.agent).sort()).toEqual([EMMA, NOVA]);
    box = () => NOT_HELD;
    await removed(chat, id);
  });

  test('has nobody to ask when the agent has no server', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'Anyone?');
    await on.held.db.execute(sql`UPDATE agents SET kind = 'remote', host = NULL WHERE id = ${EMMA}`);
    await removed(chat, id);
    expect(asks()).toEqual([]);
  });
});

describe('what a message leaves behind when it goes', () => {
  test('the next message takes its place and is unread, for people and for a stop, whatever order they went in', async () => {
    const { chat } = await talk();
    const gone = [await say(chat, 'Three'), await say(chat, 'Four'), await say(chat, 'Five')];
    expect(gone.map((message) => message.seq)).toEqual([3, 4, 5]);
    await on.rows(chat, BOB);
    await on.held.db.execute(sql`UPDATE chats SET stopped_seq = 5 WHERE id = ${chat}`);
    for (const { id } of gone) await removed(chat, id);
    const next = await say(chat, 'Three again');
    expect(next.seq).toBe(3);
    expect((await answer(chat, next.id)).status).toBe(200);
    expect((await listed(BOB))[0]).toMatchObject({ id: chat, activity: 'unread' });
  });

  test('an agent that had read the messages that went still hears the next one', async () => {
    const chat = await channel([EMMA, NOVA]);
    const gone: string[] = [];
    for (const text of ['@Nova one', '@Nova two', '@Nova three']) {
      on.boxes.calls.length = 0;
      gone.push((await say(chat, text)).id);
      const [run] = await on.runs(1);
      expect((await on.signed(EMMA, RUN, { chat, run: run?.run, pass: true })).status).toBe(200);
    }
    for (const id of gone) await removed(chat, id);
    on.boxes.calls.length = 0;
    await say(chat, '@Nova four');
    const [run] = await on.runs(1);
    expect(run).toMatchObject({ agent: EMMA, path: '/api/chat/turns' });
    expect(run?.context.map((item) => item.text)).toEqual(['@Nova four']);
  });

  test('the chat goes back to the time of its newest message, and keeps a later one', async () => {
    const { chat } = await talk();
    const before = await updatedAt(chat);
    on.clock.now += 60_000;
    const other = await talk();
    const { id, at } = await say(chat, 'Up it goes');
    expect(await updatedAt(chat)).toBe(at);
    expect((await listed()).map((one) => one.id)).toEqual([chat, other.chat]);
    await removed(chat, id);
    expect(await updatedAt(chat)).toBe(before);
    expect((await listed()).map((one) => one.id)).toEqual([other.chat, chat]);

    const early = await say(chat, 'Early');
    const late = await say(chat, 'Late');
    await removed(chat, early.id);
    expect(await updatedAt(chat)).toBe(late.at);
    on.clock.now += 60_000;
    expect((await on.api('POST', `/api/chats/${chat}/messages/${late.id}/ticket`)).status).toBe(200);
    await removed(chat, late.id);
    expect(await updatedAt(chat)).toBe(on.clock.now);
  });

  test('a place kept at the message becomes the end of the chat, and another place stays', async () => {
    const { chat, first } = await talk();
    const { id } = await say(chat, 'Here');
    expect((await on.api('PUT', `/api/chats/${chat}/place`, { message: id, part: 3 })).status).toBe(200);
    expect((await on.api('PUT', `/api/chats/${chat}/place`, { message: first, part: 4 }, BOB)).status).toBe(200);
    await removed(chat, id);
    expect((await on.api('GET', `/api/chats/${chat}`)).body.place).toBeNull();
    expect((await on.api('GET', `/api/chats/${chat}`, undefined, BOB)).body.place).toEqual({ message: first, part: 4 });
  });
});

describe('a read that asks only for what changed', () => {
  const path = (chat: string, more = ''): string => `/api/chats/${chat}?events=1${more}`;

  async function after(change: (chat: string, ids: string[]) => Promise<void>): Promise<{ partial: boolean; merged: boolean }> {
    const { chat } = await talk();
    const ids = [(await say(chat, 'One')).id, (await say(chat, 'Two')).id, (await say(chat, 'Three')).id];
    const held = (await on.api('GET', path(chat, '&partial=1'))).body;
    await change(chat, ids);
    const read = (await on.api('GET', path(chat, `&partial=1&known=${String(held.rev)}&base=${String(held.base)}`))).body;
    const truth = (await on.api('GET', path(chat))).body;
    expect(read.same).toBeUndefined();
    expect(read.rev).toBe(truth.rev);
    if (read.partial !== true) {
      expect(read.messages).toEqual(truth.messages);
      return { partial: false, merged: false };
    }
    const merged = mergeChatMessages(held.messages as Row[], { from: read.from as number, after: read.after as number, total: read.total as number, messages: read.messages as Row[] });
    if (merged !== null) expect(merged).toEqual(truth.messages as Row[]);
    return { partial: true, merged: merged !== null };
  }

  test('gets the whole page when the last message or one in the middle went', async () => {
    expect(await after(async (chat, ids) => removed(chat, ids[2] ?? ''))).toEqual({ partial: false, merged: false });
    expect(await after(async (chat, ids) => removed(chat, ids[1] ?? ''))).toEqual({ partial: false, merged: false });
  });

  test('never keeps the old message when a new one took its number', async () => {
    const again = await after(async (chat, ids) => {
      await removed(chat, ids[2] ?? '');
      expect((await say(chat, 'Three again')).seq).toBe(5);
    });
    expect(again).toEqual({ partial: true, merged: false });
  });

  test('goes on with only the new ones once the page is whole again', async () => {
    const { chat } = await talk();
    const { id } = await say(chat, 'Middle');
    await say(chat, 'Last');
    await removed(chat, id);
    const held = (await on.api('GET', path(chat, '&partial=1'))).body;
    const { id: next } = await say(chat, 'Next');
    const read = (await on.api('GET', path(chat, `&partial=1&known=${String(held.rev)}&base=${String(held.base)}`))).body;
    expect(read.partial).toBe(true);
    expect((read.messages as Row[]).map((row) => row.id)).toEqual([next]);
    const merged = mergeChatMessages(held.messages as Row[], { from: read.from as number, after: read.after as number, total: read.total as number, messages: read.messages as Row[] });
    expect(merged).toEqual(await on.rows(chat));
  });
});

describe('a guest', () => {
  const EMAIL = 'gina@outside.example';

  async function outside(method: string, path: string, who: string | null, body?: unknown): Promise<Answer> {
    const url = `${on.base}/api/shared/chats/${path}`;
    const res = who === null ? await fetch(url, { method }) : await request(url, method, await bearer({ sub: who, org_id: undefined, role: undefined }), body);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  async function invite(chat: string, access: 'read' | 'write'): Promise<string> {
    expect((await on.api('PATCH', `/api/chats/${chat}`, { guests: [{ email: EMAIL, access }] }, ALICE, 'admin')).status).toBe(200);
    const { rows } = await on.held.db.execute(sql`SELECT id FROM users WHERE email = ${EMAIL}`);
    return String((rows[0] as { id: string }).id);
  }

  async function guestSays(chat: string, guest: string, text: string): Promise<string> {
    on.clock.now += 60_000;
    const sent = await outside('POST', `${chat}/messages`, guest, { text });
    expect(sent.status).toBe(200);
    return (sent.body.message as { id: string }).id;
  }

  test('takes back their own message, and the server is asked as that guest', async () => {
    const { chat } = await talk();
    const guest = await invite(chat, 'write');
    const before = await updatedAt(chat);
    const id = await guestSays(chat, guest, 'From outside');
    expect(await outside('DELETE', `${chat}/messages/${id}`, guest)).toEqual({ status: 200, body: { removed: true } });
    expect((await on.rows(chat)).map((row) => row.id)).not.toContain(id);
    expect(await updatedAt(chat)).toBe(before);
    expect(asks()).toHaveLength(1);
    expect(asks()[0]?.ticket).toMatchObject({ act: 'watch', guest: true, user: guest, chat });
    expect(asks()[0]?.token).toEqual({ sub: guest, sid: `held_${id}` });
  });

  test('cannot take back the message of a member, nor a member theirs', async () => {
    const { chat } = await talk();
    const guest = await invite(chat, 'write');
    const ours = await say(chat, 'From Alice');
    const theirs = await guestSays(chat, guest, 'From outside');
    expect(await outside('DELETE', `${chat}/messages/${ours.id}`, guest)).toEqual({ status: 404, body: { error: 'no such message' } });
    await refused(chat, theirs, 404, 'no such message');
  });

  test('keeps a message the agent answered, holds, or may hold', async () => {
    const { chat } = await talk();
    const guest = await invite(chat, 'write');
    const answered = await guestSays(chat, guest, 'Answered');
    expect((await answer(chat, answered)).status).toBe(200);
    expect(await outside('DELETE', `${chat}/messages/${answered}`, guest)).toEqual({ status: 409, body: { error: STARTED } });
    const waiting = await guestSays(chat, guest, 'Waiting');
    box = () => HELD;
    expect(await outside('DELETE', `${chat}/messages/${waiting}`, guest)).toEqual({ status: 409, body: { error: STARTED } });
    box = () => 502;
    expect(await outside('DELETE', `${chat}/messages/${waiting}`, guest)).toEqual({ status: 503, body: { error: UNSURE } });
    expect((await on.rows(chat)).map((row) => row.id)).toEqual(expect.arrayContaining([answered, waiting]));
  });

  test('needs a seat that writes: a reader, a stranger, a member without a seat and a signed-out visitor are refused', async () => {
    const { chat } = await talk();
    const guest = await invite(chat, 'write');
    const id = await guestSays(chat, guest, 'From outside');
    await invite(chat, 'read');
    expect((await on.api('PATCH', `/api/chats/${chat}`, { public: true }, ALICE, 'admin')).status).toBe(200);
    expect((await outside('DELETE', `${chat}/messages/${id}`, guest)).status).toBe(403);
    expect((await outside('DELETE', `${chat}/messages/${id}`, 'user_01STRANGER')).status).toBe(404);
    expect((await on.api('DELETE', `/api/shared/chats/${chat}/messages/${id}`)).status).toBe(404);
    expect((await outside('DELETE', `${chat}/messages/${id}`, null)).status).toBe(401);
    expect((await on.rows(chat)).map((row) => row.id)).toContain(id);
    expect(asks()).toEqual([]);
  });
});
