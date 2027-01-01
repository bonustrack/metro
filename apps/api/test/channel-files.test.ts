import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { channels, EMMA, NOVA, THEO, words, type Answer, type Channels } from './channel-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const PATH = '/api/agents/chats/file';
const PDF = { name: 'plan.pdf', type: 'application/pdf', size: 2_100_000 };
const CSV = { id: 'file0000002', name: 'numbers.csv', type: 'text/csv', size: 900 };

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

async function together(): Promise<{ chat: string; message: string }> {
  const { chat, message } = await on.start('Hello Emma');
  await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello') });
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents: [EMMA, NOVA, THEO] })).status).toBe(200);
  await on.quiet();
  return { chat, message };
}

const sent = (answer: Answer): { message: string; file: string } => {
  const message = answer.body.message as { id: string; files: { id: string }[] };
  return { message: message.id, file: message.files[0]?.id ?? '' };
};

const lend = (agent: string, chat: string, file: string): Promise<Answer> => on.signed(agent, PATH, { chat, file });

const holders = async ({ body }: Answer): Promise<string[]> => {
  const found: string[] = [];
  for (const { host, ticket } of body.sources as { host: string; ticket: string }[]) {
    const read = await on.ticket(ticket);
    expect(read).toMatchObject({ act: 'file', message: null });
    expect(host).toBe(`${read?.agent ?? ''}.box.test`);
    found.push(`${read?.agent ?? ''} ${read?.files.map((file) => file.id).join() ?? ''}`);
  }
  return found;
};

describe('a file of a chat with several agents', () => {
  test('that a person sent to one agent is lent to the others, with a ticket for that file alone', async () => {
    const { chat } = await together();
    const { message, file } = sent(await on.write(chat, '@Nova read this', undefined, { files: [PDF] }));
    const lent = await lend(THEO, chat, file);
    expect(lent).toMatchObject({ status: 200, body: { message, file: { ...PDF, id: file } } });
    expect(await holders(lent)).toEqual([`${NOVA} ${file}`, `${EMMA} ${file}`]);
  });

  test('that an agent shared comes from that agent', async () => {
    const { chat, message } = await together();
    const reply = { parts: [{ type: 'text', text: 'Here are the numbers.' }, { type: 'file', file: CSV }], state: 'done', error: null };
    expect((await on.signed(NOVA, '/api/agents/chats/post', { chat, id: 'post0000001', after: message, reply })).status).toBe(200);
    expect((await holders(await lend(THEO, chat, CSV.id)))[0]).toBe(`${NOVA} ${CSV.id}`);
  });

  test('is named in what the others hear, with the way to open it, and stays a plain name in a chat with one agent', async () => {
    const { chat } = await together();
    const { file } = sent(await on.write(chat, 'The plan', undefined, { files: [PDF] }));
    const mark = `The plan\n[file: "plan.pdf", 2.0 MB. To open it, call session_read with chat "this" and file "${file}"]`;
    for (const call of await on.runs(3)) expect(call.context.at(-1)?.text).toBe(mark);
    expect(((await on.signed(NOVA, '/api/agents/chats/history', { chat })).body.history as { text: string }[]).at(-1)?.text).toBe(mark);
    const alone = await on.start('Alone', { files: [PDF] });
    expect(((await on.signed(EMMA, '/api/agents/chats/history', { chat: alone.chat })).body.history as { text: string }[])[0]?.text).toBe('Alone\n[file: "plan.pdf"]');
  });

  test('is lent to nobody outside the chat, not from a chat with one agent, and not once it is too old', async () => {
    const alone = await on.start('Alone', { files: [PDF] });
    const own = sent(alone.answer).file;
    expect((await lend(EMMA, alone.chat, own)).status).toBe(404);
    expect((await lend(NOVA, alone.chat, own)).status).toBe(404);
    const { chat } = await together();
    const { file } = sent(await on.write(chat, 'The plan', undefined, { files: [PDF] }));
    expect((await lend(NOVA, chat, 'file0000009')).status).toBe(404);
    expect((await lend(NOVA, chat, 'not an id')).status).toBe(400);
    expect((await lend(NOVA, chat, file)).status).toBe(200);
    await on.held.db.execute(sql`DELETE FROM chat_agents WHERE chat = ${chat} AND agent = ${THEO}`);
    expect((await lend(THEO, chat, file)).status).toBe(404);
    on.clock.now += 9 * 24 * 60 * 60_000;
    expect((await lend(NOVA, chat, file)).status).toBe(404);
  });
});
