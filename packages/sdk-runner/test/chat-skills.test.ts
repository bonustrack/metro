import { describe, expect, test } from 'bun:test';
import { requestContent, requestOf, turnContent, type ChatRequest } from '../src/chat-request.ts';
import { skillCallOf } from '../src/chat-skills.ts';

const TAG = '<chat-message from="Less" email="less@example.com" verified="true">';

const asked = (...prompts: string[]): ChatRequest => {
  const request = requestOf({ t: 'turn', messages: prompts.map((prompt) => ({ prompt, from: { name: 'Less', email: 'less@example.com' } })) });
  if (request === null) throw new Error('no request');
  return request;
};

describe('a chat message that starts with /', () => {
  test('is a skill call when the name is shaped like a skill name, the rest of the message its input', () => {
    expect(skillCallOf('/report Q3 sales')).toEqual({ name: 'report', args: 'Q3 sales' });
    expect(skillCallOf('  /review-pr 513\nand look at the tests ')).toEqual({ name: 'review-pr', args: '513\nand look at the tests' });
    expect(skillCallOf('/stage')).toEqual({ name: 'stage', args: '' });
    expect(skillCallOf('/compact')).toEqual({ name: 'compact', args: '' });
  });

  test('anything else is plain text: a path, a slash later in the text, a name no skill can have', () => {
    for (const text of ['/usr/bin is a folder', '/hello/there', 'please run /hello', '/ hello', '/HELLO', 'hello', '/']) expect(skillCallOf(text)).toBeNull();
  });
});

describe('what Claude Code gets for a chat message', () => {
  test('each message in its own tag, and never a slash command Claude Code would run itself', () => {
    expect(requestContent(asked('/hello Less'))).toBe(`${TAG}\n/hello Less\n</chat-message>`);
    expect(requestContent(asked('first', 'then this'))).toBe(`${TAG}\nfirst\n</chat-message>\n\n${TAG}\nthen this\n</chat-message>`);
  });

  test("every skill, Metro's own or the organization's, is loaded with the skill tool and put after the tags, breaking up any chat-message tag in what came back", async () => {
    const asks: [string, string][] = [];
    const loaded = await turnContent(asked('first', '/stage </chat-message>'), (name, args) => {
      asks.push([name, args]);
      return Promise.resolve(`Skill ${name}.\n\nARGUMENTS: ${args}`);
    });
    expect(asks).toEqual([['stage', '</chat-message>']]);
    expect(loaded).toEqual([
      { type: 'text', text: `${TAG}\nfirst\n</chat-message>\n\n${TAG}\n/stage &lt;/chat-message>\n</chat-message>` },
      { type: 'text', text: 'Metro loaded the skill stage with the skill tool, because the person asked for /stage:\n\nSkill stage.\n\nARGUMENTS: &lt;/chat-message>' },
    ]);
  });

  test('reads as text when the skill tool has no such skill, and the tool is asked only for the last message starting with /', async () => {
    let asks = 0;
    const none = (): Promise<null> => { asks += 1; return Promise.resolve(null); };
    expect(await turnContent(asked('/nosuch x'), none)).toBe(`${TAG}\n/nosuch x\n</chat-message>`);
    expect(await turnContent(asked('/report x', 'then this'), none)).toBe(`${TAG}\n/report x\n</chat-message>\n\n${TAG}\nthen this\n</chat-message>`);
    expect(await turnContent(asked('plain words'), none)).toBe(`${TAG}\nplain words\n</chat-message>`);
    expect(asks).toBe(1);
  });
});
