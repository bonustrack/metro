import { describe, expect, test } from 'bun:test';
import { chatLink } from '@metro-labs/core/chat-links';
import { siblingChats } from '../src/lib/chat-link-choices.ts';
import { chatQuery, editedText, insertChatLink, linkedChat, linkStarts, shownText } from '../src/lib/chat-link-text.ts';
import { matchPeople, mentionMarkdown } from '../src/lib/mention-menu.ts';
import { skillMarkdown } from '../src/lib/skill-links.ts';

const ID = '5nX40Nw2kvo';
const LINK = chatLink(`#/stage/chat/${ID}`, 'Landing page');
const WIRE = `ask ${LINK} today`;

describe('what the field shows and what is sent', () => {
  test('a chat shows as its title only', () => {
    expect(shownText(WIRE)).toBe('ask #Landing page today');
    expect(editedText('', 'hello')).toBe('hello');
    expect(editedText(WIRE, shownText(WIRE))).toBe(WIRE);
  });

  test('typing around a chat keeps its link', () => {
    expect(editedText(WIRE, 'ask #Landing page today!')).toBe(`${WIRE}!`);
    expect(editedText(WIRE, 'please ask #Landing page today')).toBe(`please ${WIRE}`);
    expect(editedText(WIRE, 'ask #Landing page, today')).toBe(`ask ${LINK}, today`);
    expect(editedText(WIRE, 'ask ##Landing page today')).toBe(`ask #${LINK} today`);
    expect(editedText(LINK, 'x#Landing page')).toBe(`x${LINK}`);
    expect(editedText(WIRE, '#Landing page today')).toBe(`${LINK} today`);
  });

  test('changing its name, or removing it, drops the link', () => {
    expect(editedText(WIRE, 'ask #Landing pag today')).toBe('ask #Landing pag today');
    expect(editedText(WIRE, 'ask #Landing big page today')).toBe('ask #Landing big page today');
    expect(editedText(WIRE, 'ask  today')).toBe('ask  today');
    expect(editedText(WIRE, '')).toBe('');
  });

  test('of two chats with one name, the one that was not touched keeps its own link', () => {
    const twin = chatLink('#/stage/chat/aB-_5678901', 'Landing page');
    const both = `${LINK} ${twin} end`;
    expect(editedText(both, '#Landing pag #Landing page end')).toBe(`#Landing pag ${twin} end`);
    expect(editedText(both, '#Landing page #Landing pag end')).toBe(`${LINK} #Landing pag end`);
  });

  test('a pasted link becomes the chat', () => {
    expect(shownText(editedText('see ', `see ${LINK}`))).toBe('see #Landing page');
  });
});

describe('the # menu', () => {
  test('opens after # at the start or after a space, not inside a word or on a chat already picked', () => {
    expect(chatQuery('#la', 3)).toEqual({ range: { start: 0, end: 3 }, typed: 'la' });
    expect(chatQuery('ask #', 5)).toEqual({ range: { start: 4, end: 5 }, typed: '' });
    expect(chatQuery('issue#12', 8)).toBeNull();
    const one = chatLink(`#/stage/chat/${ID}`, 'Landing');
    expect(chatQuery('#Landing', 8, linkStarts(one))).toBeNull();
  });

  test('puts the chat in and the caret after it', () => {
    const put = insertChatLink('ask #la now', { start: 4, end: 7 }, LINK);
    expect(put).toEqual({ text: `ask ${LINK} now`, shown: 'ask #Landing page now', caret: 18 });
    expect(editedText('ask #la now', put.text)).toBe(`ask ${LINK} now`);
    expect(insertChatLink('#', { start: 0, end: 1 }, LINK)).toEqual({ text: `${LINK} `, shown: '#Landing page ', caret: 14 });
  });

  test('lists the chats of the same agent and project, the newest first, never this one', () => {
    const chat = (id: string, over: object = {}) => ({ id, agent: 'emma', project: 'Metro', title: `T ${id}`, updatedAt: 1, ...over });
    const all = [chat('old'), chat('new', { updatedAt: 9 }), chat('me'), chat('p', { project: 'Stage' }), chat('n', { project: null }), chat('a', { agent: 'tony' })];
    expect(siblingChats(all, { agent: 'emma', project: 'Metro', chat: 'me' }).map((one) => one.id)).toEqual(['new', 'old']);
    expect(siblingChats(all, { agent: 'emma', project: null })).toEqual([]);
    expect(siblingChats(all, { agent: null, project: 'Metro' })).toEqual([]);
    expect(matchPeople(siblingChats(all, { agent: 'emma', project: 'Metro' }), 'ne').map((one) => one.id)).toEqual(['new']);
  });
});

test('a chat is a link in a message only when it is named with #', () => {
  expect(linkedChat(`https://metro.box/#/stage/chat/${ID}`, '#Landing page')).toBe(ID);
  expect(linkedChat(`https://metro.box/#/stage/chat/${ID}`, 'here')).toBeNull();
  expect(linkedChat('https://example.com', '#x')).toBeNull();
});

test('a person or a skill named in the title of a chat stays part of the title', () => {
  const text = `see ${chatLink(`#/stage/chat/${ID}`, 'fix @Emma /report now')} @Emma`;
  expect(mentionMarkdown(text, [{ id: 'agent000001', name: 'Emma' }])).toBe(`${text.slice(0, -5)}[@Emma](mention:agent000001)`);
  expect(skillMarkdown(text, new Map([['report', 'sk1']]))).toBe(text);
});
