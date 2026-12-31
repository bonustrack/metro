import { describe, expect, test } from 'bun:test';
import { chatLink, chatLinkLabel, chatLinkSpans, chatOfUrl, CLOSED_CHAT, messageOfUrl, retitled, withChatLinks } from '../src/chat-links.ts';

const LAND = '5nX40Nw2kvo';
const OTHER = 'aB-_5678901';
const link = chatLink(`#/stage/chat/${LAND}`, 'Landing page');

describe('a link to a chat in a message', () => {
  test('is a markdown link that names the chat with #', () => {
    expect(link).toBe(`[#Landing page](https://metro.box/#/stage/chat/${LAND})`);
    expect(chatLinkSpans(`ask ${link} now`)).toEqual([{ id: LAND, title: 'Landing page', url: `https://metro.box/#/stage/chat/${LAND}`, start: 4, end: 4 + link.length }]);
  });

  test('keeps out of its name what would break the link', () => {
    expect(['[WIP] a (b)', '##x', ' a\n b ', '`run` it', '[]', ''].map(chatLinkLabel)).toEqual(['WIP a b', 'x', 'a b', 'run it', 'chat', 'chat']);
    for (const title of ['[WIP] a (b)', '`run` it', 'a_b *c* 🎯']) expect(chatLinkSpans(chatLink(`#/o/chat/${LAND}`, title))).toHaveLength(1);
  });

  test('another site, another page and a link that does not name the chat with # are left alone', () => {
    for (const text of [`[#x](https://evil.example/#/o/chat/${LAND})`, `[#x](https://metro.box/#/o/agents)`, `[x](https://metro.box/#/o/chat/${LAND})`, `[#x](https://metro.box/#/o/chat/${LAND}/worker)`, `https://metro.box/#/o/chat/${LAND}`]) {
      expect(chatLinkSpans(text)).toEqual([]);
      expect(retitled(text, new Map())).toBe(text);
    }
    expect(chatOfUrl(`https://metro.box/#/o/chat/${LAND}`)).toBe(LAND);
    expect(chatOfUrl(`https://metro.box/#/o/chat/${LAND}?x`)).toBeNull();
  });

  test('may point at one message of the chat, and keeps it under a new title', () => {
    const url = `https://metro.box/#/stage/chat/${LAND}/message/${OTHER}`;
    expect(chatLinkSpans(`[#x](${url})`)).toEqual([{ id: LAND, title: 'x', url, start: 0, end: url.length + 6 }]);
    expect(retitled(`[#x](${url})`, new Map([[LAND, 'Home']]))).toBe(`[#Home](${url})`);
    expect(retitled(`[#x](${url})`, new Map([[OTHER, 'Home']]))).toBe(CLOSED_CHAT);
    expect([chatOfUrl(url), messageOfUrl(url)]).toEqual([LAND, OTHER]);
    expect(messageOfUrl(`https://metro.box/#/stage/chat/${LAND}`)).toBeNull();
    for (const bad of [`${url}x`, `${url}/more`, url.replace(OTHER, 'short'), url.replace('metro.box', 'evil.example')]) expect([chatOfUrl(bad), messageOfUrl(bad)]).toEqual([null, null]);
  });

  test('shows the title of now to who may open the chat, and no title at all to anyone else', () => {
    const text = `${link} and ${chatLink(`#/stage/chat/${OTHER}`, 'Secret plan')}!`;
    expect(retitled(text, new Map([[LAND, 'Home [v2]']]))).toBe(`[#Home v2](https://metro.box/#/stage/chat/${LAND}) and ${CLOSED_CHAT}!`);
    expect(withChatLinks(text, ({ title }) => `#${title}`)).toBe('#Landing page and #Secret plan!');
  });
});
