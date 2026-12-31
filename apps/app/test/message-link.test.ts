import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { toChatMessage } from '@metro-labs/client/api/chats';
import { noteRoutedOrganization } from '@metro-labs/client/auth/org-route';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { linkedMessage, messageLink } from '../src/lib/message-link.ts';
import { askedNow, linkState } from '../src/lib/use-linked-message.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const CHAT = 'chat0000001';
const MESSAGE = 'message0001';
const OLD = 'message0000';

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue(), location: { hash: () => '', replace: () => undefined, assign: () => undefined, origin: () => 'https://metro.box' } as never });
  noteRoutedOrganization('stage-labs');
});

afterEach(() => {
  noteRoutedOrganization(null);
});

describe('the link of a message', () => {
  test('names the organization, the chat and the message, and opens in the app when it is in a text', () => {
    const link = messageLink(CHAT, MESSAGE);
    expect(link).toBe(`https://metro.box/#/stage-labs/chat/${CHAT}/message/${MESSAGE}`);
    expect(linkedMessage(link)).toBe(`#/stage-labs/chat/${CHAT}/message/${MESSAGE}`);
  });

  test('any other link in a text stays an outside link', () => {
    for (const other of [`https://metro.box/#/stage-labs/chat/${CHAT}`, `https://evil.example/#/stage-labs/chat/${CHAT}/message/${MESSAGE}`, 'https://metro.box/', 'https://example.com']) expect(linkedMessage(other)).toBeNull();
  });
});

describe('a linked message', () => {
  const history = { messages: [toChatMessage({ id: MESSAGE, seq: 501, text: 'Hi', role: 'user' })], people: [] };
  const read = { history, more: true, error: null };

  test('is found on the page, else in the earlier messages, one page after the other', () => {
    expect(linkState(MESSAGE, read, true)).toBe('here');
    expect(linkState(OLD, read, false)).toBe('reading');
    expect(linkState(OLD, { ...read, history: { ...history, messages: [toChatMessage({ id: OLD, seq: 1, text: 'First', role: 'user' }), ...history.messages] } }, false)).toBe('here');
  });

  test('is missing only once the whole chat was read again, and a read that failed is not a missing message', () => {
    expect(linkState(OLD, { ...read, more: false }, true)).toBe('reading');
    expect(linkState(OLD, { ...read, more: false }, false)).toBe('missing');
    expect(linkState(OLD, { ...read, error: new Error('offline') }, false)).toBe('failed');
  });

  test('the plain chat forgets the message, so going back to its link shows it again; a worker does not', () => {
    const shown = { message: MESSAGE, turn: 2, over: true };
    const at = (message?: string, worker?: string) => ({ message, worker });
    expect(askedNow(shown, at(MESSAGE), 2)).toBe(shown);
    expect(askedNow(shown, at(MESSAGE), 3)).toEqual({ message: MESSAGE, turn: 3, over: false });
    expect(askedNow(shown, at(undefined, 'worker1'), 0)).toBe(shown);
    const plain = askedNow(shown, at(), 0);
    expect(plain).toEqual({ message: null, turn: 2, over: true });
    expect(askedNow(plain, at(), 0)).toBe(plain);
    expect(askedNow(plain, at(MESSAGE), 2)).toEqual({ message: MESSAGE, turn: 2, over: false });
  });
});

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const pushed = [];
mock.module('react-native', () => ({ Platform: { OS: 'android' } }));
mock.module('expo-router', () => ({ router: { push: (path) => pushed.push(path) } }));
mock.module('expo/fetch', () => ({ fetch: globalThis.fetch }));

const { prepareLocation, noteRouteHash } = await import('./src/lib/location.js');
const { goHash } = await import('./src/lib/nav.js');
const { redirectSystemPath } = await import('./src/app/+native-intent.js');
const { useAskedTurn } = await import('./src/lib/message-link.js');
prepareLocation();

const turn = (message) => Number(renderToStaticMarkup(createElement(() => String(useAskedTurn(message)))));
const page = '/stage-labs/chat/${CHAT}';
const link = page + '/message/${MESSAGE}';
noteRouteHash('#' + page);
goHash('#' + link);
assert.deepEqual(pushed.splice(0), [link]);
assert.equal(turn('${MESSAGE}'), 1);
assert.equal(turn('${OLD}'), 0);

noteRouteHash('#' + link);
goHash('#' + link);
assert.deepEqual(pushed, []);
assert.equal(turn('${MESSAGE}'), 2);
assert.equal(redirectSystemPath({ path: 'metro:/' + link, initial: false }), null);
assert.deepEqual(pushed, []);
assert.equal(turn('${MESSAGE}'), 3);

goHash('#' + page + '/message/${OLD}');
goHash('#' + page);
assert.deepEqual(pushed.splice(0), [page + '/message/${OLD}', page]);
assert.equal(turn('${MESSAGE}'), 0);
assert.equal(redirectSystemPath({ path: 'metro:/' + link, initial: true }), link);
`;

test('a link opened again on its own page asks for the message again, without a second page to go back over', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
