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
