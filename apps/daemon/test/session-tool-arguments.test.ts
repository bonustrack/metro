import { afterEach, expect, test } from 'bun:test';
import { runSessionTool, setSessionToolsHost } from '../src/mcp/session-tools.ts';

const asked: string[] = [];

const run = async (name: string, args: Record<string, unknown>): Promise<{ text: string; bad: boolean }> => {
  const result = await runSessionTool(name, args, 'stream00001', ['user_01ALICE']);
  return { text: result.content.map((part) => part.text).join('\n'), bad: result.isError === true };
};

afterEach(() => {
  asked.length = 0;
  setSessionToolsHost(null);
});

test('a model that guesses the names of the arguments is told the right ones, and the list says them first', async () => {
  setSessionToolsHost({
    chatOf: () => 'chat0000001',
    deliver: () => Promise.resolve(true),
    call: (act) => {
      asked.push(act);
      return Promise.resolve({ project: 'Metro', chats: [{ id: 'chat0000002', link: '[#Other](https://metro.box/#/stage/chat/chat0000002)', updatedAt: 1, write: true }] });
    },
  });
  for (const args of [{ session_id: 'chat0000002' }, {}]) expect(await run('session_read', args)).toEqual({ text: 'chat is missing. Call it with {"chat": "<id>"}.', bad: true });
  for (const args of [{ chat: 'chat0000002', message: 'hi' }, { text: 'hi' }]) expect((await run('session_send', args)).text).toContain('{"chat": "<id>", "text": "<message>"}');
  expect(asked).toEqual([]);
  expect((await run('session_list', {})).text).toContain('session_read {"chat": "<id>"}');
});

test('an agent reads the older messages of its own chat with "this", past the newest ones', async () => {
  const bodies: Record<string, unknown>[] = [];
  setSessionToolsHost({
    chatOf: () => 'chat0000001',
    deliver: () => Promise.resolve(true),
    call: (_act, body) => {
      bodies.push(body);
      return Promise.resolve({ title: 'Plan', link: '[#Plan](https://metro.box/#/stage/chat/chat0000001)', older: 4, messages: [{ who: 'Nova (agent)', text: 'I take the parser.', at: 1 }] });
    },
  });
  const read = await run('session_read', { chat: 'this', count: 20, skip: 40 });
  expect(bodies).toEqual([{ chat: 'chat0000001', by: 'user_01ALICE', target: 'chat0000001', count: 20, skip: 40 }]);
  expect(read.text).toContain('Nova (agent)');
  expect(read.text).toContain('4 older ones are left out');
});
