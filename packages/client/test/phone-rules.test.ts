import { describe, expect, test } from 'bun:test';
import { consequence } from '../src/phone/guard.js';
import { addressOf, hostOf, mayLoad, shortUrl } from '../src/phone/rules.js';
import { checked, maskOf, pointIn, regionIn, sameBoxes, Shots, WHOLE } from '../src/phone/shots.js';
import { Sites } from '../src/phone/sites.js';
import { StepError, Turn } from '../src/phone/turn.js';

const view = { left: 0, top: 0, width: 400, height: 800 };
const page = { doc: 'doc', time: 1, view };

describe('which addresses the phone opens', () => {
  test('public web pages only, in the page and in a frame', () => {
    for (const url of ['https://example.com/a?b=1', 'http://example.com/', 'https://8.8.8.8/', 'about:blank']) expect(mayLoad(url, true)).toBe(true);
    for (const url of ['https://a:b@example.com/', 'http://localhost/', 'http://10.1.2.3/', 'http://[::1]/', 'http://192.168.1.1/', 'http://box.local/', 'https://example.com:8443/', 'intent://x#Intent;end', 'tel:123', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi']) expect(mayLoad(url, true)).toBe(false);
    expect(mayLoad('data:text/html,hi', false)).toBe(true);
    expect(mayLoad('http://127.0.0.1/', false)).toBe(false);
  });

  test('what the person types is an address or a search', () => {
    expect(addressOf(' example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(addressOf('http://example.com')).toBe('http://example.com');
    for (const text of ['watering can', 'phuket', '3.5', 'localhost', 'javascript:alert(1)']) expect(addressOf(text)).toBe(`https://www.google.com/search?q=${encodeURIComponent(text)}`);
  });

  test('an address shown to the agent hides what may sign someone in', () => {
    expect(shortUrl('https://example.com/a?access_token=abc&q=lamp&code=99#session=z')).toBe('https://example.com/a?access_token=…&q=lamp&code=…#session=…');
    expect(shortUrl(`https://example.com/${'a'.repeat(400)}`)).toHaveLength(201);
    expect(hostOf('about:blank')).toBe('');
  });
});

describe('the choice of the person per site', () => {
  const rig = (stored: string | null = null) => {
    const saved = { text: stored };
    return { saved, sites: new Sites({ read: () => saved.text, write: (text) => { saved.text = text; } }) };
  };

  test('read only reads, deny does neither, and nothing carries to another hostname', () => {
    const { sites, saved } = rig();
    expect(sites.allows('example.com', 'read')).toBe(false);
    sites.decide('example.com', 'read');
    expect(sites.allows('example.com', 'read')).toBe(true);
    expect(() => sites.allows('example.com', 'act')).toThrow('only to read');
    expect(sites.allows('www.example.com', 'read')).toBe(false);
    sites.decide('example.com', 'deny');
    expect(() => sites.allows('example.com', 'read')).toThrow('does not allow you');
    expect(sites.open('example.com')).toBe(false);
    expect(saved.text).toBe('[]');
  });

  test('only always is stored, is read back, and can be taken away', () => {
    const { sites, saved } = rig();
    sites.decide('example.com', 'once');
    sites.decide('example.org', 'always');
    expect(saved.text).toBe('["example.org"]');
    const later = rig(saved.text);
    expect(later.sites.allows('example.org', 'act')).toBe(true);
    expect(later.sites.allows('example.com', 'read')).toBe(false);
    later.sites.forget('example.org');
    expect(later.saved.text).toBe('[]');
    expect(later.sites.allows('example.org', 'read')).toBe(false);
  });

  test('a stored list that is broken or holds something else than public hosts allows nothing', () => {
    for (const text of ['{', '{"a":1}', '[1,"localhost","10.0.0.1","Example.com/x"]']) expect(rig(text).sites.list()).toEqual([]);
  });
});

test('a final button is confirmed in the usual languages, and an ordinary one is not', () => {
  const said = (label: string, over = {}): string | null => consequence({ label, final: true, payment: false, ...over });
  for (const label of ['Buy now', 'Pay €12.40', 'Send', 'Delete account', 'Place your order', 'Publier', 'Payer 12 €', 'Löschen', 'Enviar', 'Post', 'icon | Send message']) expect(said(label)).not.toBeNull();
  for (const label of ['Search', 'Next', 'Add to basket', 'Posts', 'How to send money to a friend abroad safely', 'Sort order', '']) expect(said(label)).toBeNull();
  expect(said('Send', { final: false })).toBeNull();
  expect(said('Continue', { final: false, payment: true })).toBe('Continue');
  expect(said('', { payment: true })).toBe('Submit a payment form');
});

describe('screenshots and the points in them', () => {
  test('a point maps through a zoom back to the page, and only inside its own picture and tab', () => {
    const shots = new Shots();
    const whole = shots.add({ tab: 't1', page, region: WHOLE, width: 600, height: 1200 });
    expect(pointIn(whole, 300, 600)).toEqual({ x: 200, y: 400 });
    const region = regionIn(whole, { x: 300, y: 600, width: 150, height: 300 });
    expect(region).toEqual({ x: 0.5, y: 0.5, width: 0.25, height: 0.25 });
    const close = shots.add({ tab: 't1', page, region, width: 600, height: 1200 });
    expect(pointIn(close, 0, 0)).toEqual({ x: 200, y: 400 });
    expect(pointIn(close, 600, 1200)).toEqual({ x: 300, y: 600 });
    expect(() => pointIn(whole, 601, 0)).toThrow('600 by 1200');
    expect(() => regionIn(whole, { x: 0, y: 0, width: 4, height: 50 })).toThrow('at least 8');
    expect(() => shots.get(whole.id, 't2')).toThrow('of tab t1');
    expect(() => shots.get('s99', 't1')).toThrow('Take a new one');
    for (let i = 0; i < 20; i += 1) shots.add({ tab: 't1', page, region: WHOLE, width: 1, height: 1 });
    expect(() => shots.get(whole.id, 't1')).toThrow('too old');
  });

  test('a mask covers a little more than the field, a moved field is noticed and an empty picture refused', () => {
    expect(maskOf({ x: 100, y: 200, width: 100, height: 40 }, view)).toEqual({ x: 0.24, y: 0.245, width: 0.27, height: expect.closeTo(0.06) });
    expect(maskOf({ x: -50, y: -50, width: 500, height: 900 }, view)).toEqual(WHOLE);
    const box = { x: 1, y: 1, width: 10, height: 10 };
    expect(sameBoxes([box], [{ ...box, x: 1.5 }])).toBe(true);
    expect(sameBoxes([box], [{ ...box, y: 30 }])).toBe(false);
    expect(sameBoxes([box], [])).toBe(false);
    const picture = { image: 'aaaa', width: 10, height: 10, blank: true };
    expect(checked(picture, false)).toEqual(picture);
    expect(() => checked(picture, true)).toThrow('empty picture');
    expect(() => checked({ ...picture, blank: false, image: 'a'.repeat(2_000_004) }, true)).toThrow('too large');
  });
});

test('a stopped turn ends what it waits for and starts nothing more', async () => {
  const turn = new Turn();
  const waiting = turn.until(() => new Promise(() => undefined));
  turn.stop(new StepError('taken'));
  turn.stop(new StepError('later'));
  await expect(waiting).rejects.toThrow('taken');
  let ran = false;
  await expect(turn.until(() => { ran = true; return Promise.resolve(); })).rejects.toThrow('taken');
  expect(ran).toBe(false);
});
