import { expect, test } from 'bun:test';
import { chatPartOf } from '../src/chat.js';
import { PHONE_IMAGE_MAX, PHONE_TEXT_MAX, phoneAnswer, phoneCommand, phoneMistake } from '../src/phone-browser.js';
import { publicHost, webPage } from '../src/public-host.js';

const click = { action: 'click', ref: 'e1' };

test('a phone command holds just the fields of one known action, or a short batch of them', () => {
  for (const command of [
    { action: 'open', url: 'https://example.com/', newTab: true }, { action: 'tabs' }, { action: 'switch', tab: 't2' }, { action: 'close' }, { action: 'close', tab: 't2' },
    { action: 'snapshot' }, { action: 'snapshot', interactive: true, ref: 'e4' }, { action: 'read' }, { action: 'find', text: 'price' }, { action: 'screenshot', marks: true },
    { action: 'zoom', shot: 's1', x: 0, y: 0, width: 100, height: 80.5 }, click, { action: 'click', shot: 's1', x: 4, y: 8 }, { action: 'press', ref: 'e2' },
    { action: 'drag', shot: 's1', x: 1, y: 2, toX: 3, toY: 4 }, { action: 'type', ref: 'e2', text: '', clear: true }, { action: 'set', ref: 'e2', value: '2027-01-02' },
    { action: 'key', key: 'Enter' }, { action: 'scroll', direction: 'down' }, { action: 'scroll', ref: 'e9' }, { action: 'back' }, { action: 'forward' }, { action: 'wait', ms: 5000 }, { action: 'wait', text: 'Done' },
    { action: 'batch', steps: [click, { action: 'read' }] },
  ]) expect(phoneCommand(command)).toEqual(command as never);
  for (const command of [
    null, [], {}, { action: 'evaluate', text: '1' }, { action: 'toString' }, { ...click, chat: 'chat0000001' }, { action: 'click' }, { ...click, shot: 's1', x: 1, y: 1 }, { action: 'click', shot: 's1', x: 1 },
    { action: 'click', shot: 's1', x: -1, y: 0 }, { action: 'click', shot: 's1', x: Number.NaN, y: 0 }, { action: 'open', url: 'javascript:1' }, { action: 'open' }, { action: 'key', key: 'F12' },
    { action: 'type', ref: 'e1', text: 'a'.repeat(4001) }, { action: 'scroll', direction: 'down', pixels: -5 }, { action: 'wait', ms: 5001 }, { action: 'wait' }, { action: 'batch', steps: [] },
    { action: 'batch', steps: Array.from({ length: 9 }, () => click) }, { action: 'batch', steps: [{ action: 'batch', steps: [click] }] }, { action: 'batch', steps: [click], ref: 'e1' },
  ]) expect(phoneCommand(command)).toBeNull();
});

test('a wrong command is answered with the fields that action takes', () => {
  expect(phoneMistake({ action: 'click', x: 1 })).toBe('click takes: ref; or shot, x, y. A field ending in ? is optional. Use no other field.');
  expect(phoneMistake({ action: 'batch', steps: [click, { action: 'read', ref: 'e1' }] })).toStartWith('read takes: no other field.');
  expect(phoneMistake({ action: 'eval' })).toStartWith('Use one of these actions: open, tabs,');
  expect(phoneMistake({ action: 'batch', steps: Array.from({ length: 9 }, () => click) })).toBe('A batch takes 8 steps at most.');
});

test('a phone answer is a bounded text with at most one bounded image, and nothing else gets through', () => {
  expect(phoneAnswer({ id: 1, busy: true, text: 'more' })).toEqual({ id: 1, busy: true });
  expect(phoneAnswer({ id: 1, ok: true, text: 'a', image: '/9j/', html: '<b>' })).toEqual({ id: 1, ok: true, text: 'a', image: '/9j/' });
  expect(phoneAnswer({ id: 1, ok: false, text: 'a' })).toEqual({ id: 1, ok: false, text: 'a' });
  for (const answer of [
    null, 'ok', { id: '1', ok: true, text: 'a' }, { id: 1, ok: 'yes', text: 'a' }, { id: 1, ok: true }, { id: 1, ok: true, text: 'a'.repeat(PHONE_TEXT_MAX + 1) },
    { id: 1, ok: true, text: 'a', image: 'a'.repeat(PHONE_IMAGE_MAX * 2) }, { id: 1, ok: true, text: 'a', image: 7 }, { id: 1, ok: false, text: 'a', image: '/9j/' },
  ]) expect(phoneAnswer(answer)).toBeNull();
});

test('only public web addresses pass, also those written in unusual ways', () => {
  for (const url of ['https://example.com/', 'http://a.example.co.uk/x?y#z', 'https://8.8.8.8/', 'https://[2606:4700::1111]/']) expect(webPage(url)?.href).toBe(url);
  for (const url of ['http://127.1/', 'http://0x7f.1/', 'http://2130706433/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://100.64.0.1/', 'http://a.localhost/', 'http://printer.lan/', 'http://intranet/', 'https://u@example.com/', 'https://example.com:444/', 'https://example.com\\@10.0.0.1/', ' https://example.com/', 'ftp://example.com/']) expect(webPage(url)).toBeNull();
  expect(publicHost('example.com')).toBe(true);
  expect(publicHost('example')).toBe(false);
});

test('the chat keeps none of what the phone browser typed or read', () => {
  const part = { type: 'tool', id: 'tool1', name: 'mcp__metro__phone_browser', ok: true };
  expect(chatPartOf({ ...part, input: 'typed value', result: 'page', now: 'private' })).toEqual({ ...part, input: '', result: null });
});
