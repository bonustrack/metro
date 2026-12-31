import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { NOTES_MAX } from '@metro-labs/core/chat-notes';
import { BOB, channels, EMMA, NOVA, THEO, words, type Answer, type Channels } from './channel-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

async function together(): Promise<string> {
  const { chat, message } = await on.start('Hello Emma');
  await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello') });
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents: [EMMA, NOVA] })).status).toBe(200);
  await on.quiet();
  return chat;
}

const notes = (agent: string, chat: string, change: Record<string, unknown> = {}): Promise<Answer> => on.signed(agent, '/api/agents/chats/notes', { chat, ...change });

describe('the notes the agents of a chat share', () => {
  test('one agent adds to them, another replaces them, and people read them with who changed them last', async () => {
    const chat = await together();
    expect((await notes(EMMA, chat)).body).toEqual({ text: '', revision: 0, by: null, at: null });
    expect((await on.api('GET', `/api/chats/${chat}`)).body.channel).toMatchObject({ notes: null });
    expect((await notes(EMMA, chat, { add: '- Emma: the api' })).body).toEqual({ revision: 1 });
    expect((await notes(NOVA, chat, { add: '- Nova: the page' })).body).toEqual({ revision: 2 });
    expect((await notes(EMMA, chat)).body).toMatchObject({ text: '- Emma: the api\n- Nova: the page', revision: 2, by: 'Nova' });
    expect((await notes(EMMA, chat, { text: '# Done', revision: 2 })).body).toEqual({ revision: 3 });
    expect((await on.api('GET', `/api/chats/${chat}/notes`, undefined, BOB)).status).toBe(404);
    expect((await on.api('GET', `/api/chats/${chat}/notes`)).body).toEqual({ text: '# Done', revision: 3, agent: EMMA, at: on.clock.now });
    expect((await on.api('GET', `/api/chats/${chat}`)).body.channel).toMatchObject({ notes: { revision: 3, agent: EMMA, at: on.clock.now } });
  });

  test('two agents that add at the same time both keep their line, and one that replaces an old version is refused', async () => {
    const chat = await together();
    await Promise.all([notes(EMMA, chat, { add: 'one' }), notes(NOVA, chat, { add: 'two' })]);
    const { text } = (await notes(EMMA, chat)).body;
    expect(String(text).split('\n').sort()).toEqual(['one', 'two']);
    const late = await notes(NOVA, chat, { text: 'mine alone', revision: 1 });
    expect(late).toMatchObject({ status: 409, body: { error: 'The notes changed since you read them: they are at revision 2. Read them again, then write.' } });
    expect((await notes(EMMA, chat)).body.text).toBe(text);
  });

  test('a change wakes no agent and is sealed in the database', async () => {
    const chat = await together();
    on.boxes.calls.length = 0;
    await notes(EMMA, chat, { add: 'the secret plan' });
    await on.quiet();
    expect(on.boxes.calls).toEqual([]);
    const { rows } = await on.held.db.execute(sql`SELECT body FROM chat_notes WHERE chat = ${chat}`);
    expect(JSON.stringify(rows)).not.toContain('secret plan');
  });

  test('are refused to an agent that is not in the chat, in a chat with one agent, too long and in a wrong shape', async () => {
    const alone = await on.start('Alone');
    expect((await notes(EMMA, alone.chat, { add: 'x' })).status).toBe(409);
    const chat = await together();
    expect((await notes(THEO, chat)).status).toBe(404);
    for (const change of [{ add: '' }, { text: 'no revision' }, { add: 'x', text: 'y', revision: 0 }]) expect((await notes(EMMA, chat, change)).status).toBe(400);
    expect((await notes(EMMA, chat, { add: 'x'.repeat(NOTES_MAX) })).status).toBe(200);
    expect((await notes(EMMA, chat, { add: 'x' })).status).toBe(400);
  });
});
