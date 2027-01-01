import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { isRecord } from '@metro-labs/core/is-record';
import { pageSource } from '../scripts/page-script.js';
import { PAGE_SCRIPT, PAGE_SOURCE } from '../src/phone/page-script.js';
import type { PageCalls } from '../src/phone/page/calls.js';
import { Chromium, hasChromium, type Page } from './chromium.js';
import { phonePages } from './phone-pages.js';

setDefaultTimeout(60_000);

const HOST = 'shop.example.com';
const NONCE = 'nonce';
let site: ReturnType<typeof phonePages>;
let chromium: Chromium;
let page: Page;
let serial = 0;
const answers = new Map<number, (answer: Record<string, unknown>) => void>();

async function raw<K extends keyof PageCalls>(method: K, args: PageCalls[K]['args'], host = HOST): Promise<Record<string, unknown>> {
  const id = ++serial;
  const answer = new Promise<Record<string, unknown>>((resolve) => { answers.set(id, resolve); });
  await page.run(`${PAGE_SCRIPT}(${JSON.stringify({ nonce: NONCE, id, next: 1, host, method, args })})`);
  return answer;
}

async function call<K extends keyof PageCalls>(method: K, args: PageCalls[K]['args']): Promise<PageCalls[K]['result']> {
  const { ok, result, error } = await raw(method, args);
  if (ok !== true) throw new Error(String(error));
  return result as PageCalls[K]['result'];
}

async function open(path: string): Promise<string> {
  const { errorText } = await page.send('Page.navigate', { url: `http://${HOST}${path}` });
  if (errorText !== undefined) throw new Error(`${path} did not open: ${String(errorText)}`);
  while (await page.run(`location.pathname + document.readyState`) !== `${path}complete`) await Bun.sleep(20);
  return call('page', {});
}

const refOf = (text: string, name: string): string => new RegExp(`\\[(e\\d+) [^\\]]*?"${name}`).exec(text)?.[1] ?? `missing ${name} in ${text}`;
const act = async (work: Promise<unknown>): Promise<string> => { await work; await call('settle', { idle: 600 }); return call('changes', {}); };
async function click(ref: string): Promise<string> {
  const spot = await call('target', { ref });
  return act(call('click', { x: spot.x, y: spot.y, hold: 0 }));
}

test('the built page script matches its source', async () => {
  expect(PAGE_SOURCE, 'run bun packages/client/scripts/page-script.ts').toBe(await pageSource());
});

describe.skipIf(!hasChromium)('the page script in Chromium', () => {
  beforeAll(async () => {
    site = phonePages();
    chromium = new Chromium(site.port);
    page = await chromium.page();
    await page.send('Runtime.addBinding', { name: 'metroPost' });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.ReactNativeWebView = { postMessage: (text) => metroPost(text) }' });
    page.on((method, params) => {
      if (method !== 'Runtime.bindingCalled') return;
      const answer: unknown = JSON.parse(String(params.payload));
      if (isRecord(answer) && typeof answer.id === 'number') answers.get(answer.id)?.(answer);
    });
  });
  afterAll(() => { chromium.stop(); site.stop(); });

  test('a snapshot names controls and their state, and hides secrets and hidden elements', async () => {
    const text = await open('/form');
    for (const part of ['# Account', 'textbox "Name" value=""', 'checkbox "I agree" not checked', 'select "Plan" value="Free" options: Free | Pro | Team', 'date "Birthday"', 'button "Continue" disabled']) expect(text).toContain(part);
    expect(text).toContain('textbox "Password" secret, filled, only the person may fill it');
    expect(text).toContain('textbox "Card number" secret, filled');
    for (const part of ['hunter2', '4242', 'Hidden']) expect(text).not.toContain(part);
  });

  test('typing works in a controlled input and a contenteditable, and is refused in secret fields', async () => {
    const text = await open('/form');
    expect(await act(call('type', { ref: refOf(text, 'Name'), text: 'Ada', clear: false }))).toContain('Hello Ada');
    expect(await act(call('type', { ref: refOf(text, 'Name'), text: ' L', clear: false }))).toContain('value="Ada L"');
    expect(await act(call('type', { ref: refOf(text, 'Name'), text: 'Bob', clear: true }))).toContain('Hello Bob');
    expect(await act(call('type', { ref: refOf(text, 'Bio'), text: 'Writes code', clear: false }))).toContain('textbox "Bio" value="Writes code"');
    await expect(call('type', { ref: refOf(text, 'Password'), text: 'x', clear: true })).rejects.toThrow('Take over');
    await expect(call('set', { ref: refOf(text, 'Card number'), value: '1' })).rejects.toThrow('Take over');
    expect(await page.run('document.querySelector("[name=password]").value')).toBe('hunter2');
    await page.run('document.hasFocus = () => false; window.told = []; for (const type of ["focus", "blur", "focusout"]) addEventListener(type, (event) => { if (!event.isTrusted) told.push(type + " " + event.target.id); }, true)');
    await call('type', { ref: refOf(text, 'Name'), text: 'Eve', clear: true });
    await call('type', { ref: refOf(text, 'Bio'), text: '.', clear: false });
    expect(await page.run('told.join()')).toBe('blur rich,focusout rich,focus name,blur name,focusout name,focus rich');
  });

  test('set changes a checkbox, a select and a date, and explains a wrong value', async () => {
    const text = await open('/form');
    expect(await act(call('set', { ref: refOf(text, 'I agree'), value: 'true' }))).toContain('checkbox "I agree" checked');
    expect(await act(call('set', { ref: refOf(text, 'Plan'), value: 'pro' }))).toContain('value="Pro"');
    expect(await act(call('set', { ref: refOf(text, 'Birthday'), value: '2000-02-03' }))).toContain('value="2000-02-03"');
    await expect(call('set', { ref: refOf(text, 'Plan'), value: 'Gold' })).rejects.toThrow('no one option');
    await expect(call('set', { ref: refOf(text, 'Birthday'), value: 'soon' })).rejects.toThrow('2026-01-31');
    await expect(call('target', { ref: refOf(text, 'Plan') })).rejects.toThrow('Use set');
    await expect(call('target', { ref: refOf(text, 'Continue') })).rejects.toThrow('disabled');
  });

  test('open shadow roots work, and closed ones and frames are reported as unreadable', async () => {
    const text = await open('/shadow');
    expect(text).toContain('shut-box 200x60: its content cannot be read here');
    expect(text).toContain('frame "Map"');
    expect(await click(refOf(text, 'Shadow button'))).toContain('+ Pressed in shadow');
  });

  test('a route change gives a full snapshot, an action that does nothing says so, and old refs are stale', async () => {
    const text = await open('/spa/one');
    expect(await click(refOf(text, 'More'))).toBe('Changed on the page (~ updated, + new, - gone):\n+ One more line');
    const two = await click(refOf(text, 'Two'));
    expect(two).toContain('# Two\nLoaded');
    await expect(call('target', { ref: refOf(text, 'More') })).rejects.toThrow('Take a snapshot');
    expect(await act(call('key', { key: 'Escape' }))).toBe('Nothing on the page changed.');
    expect(await raw('page', {}, 'other.example.com')).toMatchObject({ ok: false, moved: true });
  });

  test('a page that comes back from the browser cache settles at once and is shown in full', async () => {
    const text = await open('/login');
    await act(call('key', { key: 'Escape' }));
    await page.run('dispatchEvent(new Event("beforeunload")); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))');
    const from = performance.now();
    await call('settle', { idle: 100 });
    expect(performance.now() - from).toBeLessThan(4000);
    expect(await call('changes', {})).toBe(text);
  });

  test('a long page is cut with a note, keeps its fixed header and follows the scroll position', async () => {
    const text = await open('/long');
    expect(text.length).toBeLessThan(10_500);
    expect(text).toContain('button "Menu"');
    expect(text).toMatch(/Truncated: \d+ lines below left out/);
    expect(await call('scroll', { direction: 'down', pixels: 4000 })).toMatch(/Scrolled down by 4000 pixels\. \d+ pixels are left/);
    const later = await call('page', {});
    expect(later).not.toContain('Paragraph 5 ');
    expect(later).toContain('lines above this');
    expect(await call('find', { text: 'paragraph 599' })).toContain('1 found');
  });

  test('a covered element, a modal dialog and a slow load are reported', async () => {
    await expect(call('target', { ref: refOf(await open('/click'), 'Under') })).rejects.toThrow('Cookie wall');
    const files = await click(refOf(await open('/dialog'), 'Remove file'));
    expect(files).toContain('A dialog is open');
    expect(await click(refOf(files, 'Remove'))).toBe('The dialog closed. Changed on the page (~ updated, + new, - gone):\n+ No file\n- One file');
    expect(await click(refOf(await open('/slow'), 'Load'))).toContain('+ Finished');
  });

  test('find matches words, roles and near misses', async () => {
    await open('/order');
    expect(await call('find', { text: 'extra cheese checkbox' })).toMatch(/^1 found:\n\[e\d+ checkbox "Extra cheese"/);
    expect(await call('find', { text: 'basket' })).toContain('button "Add to basket"');
    expect(await call('find', { text: 'buy later' })).toContain('No exact match. Closest:');
    expect(await call('find', { text: 'airplane' })).toContain('Nothing on the page matches');
  });

  test('Enter submits a form, and a point is refused after a scroll', async () => {
    const text = await open('/login');
    await act(call('type', { ref: refOf(text, 'Email'), text: 'ada@example.com', clear: false }));
    expect(await call('enter', {})).toMatchObject({ label: 'Next', final: true, payment: false });
    expect(await act(call('key', { key: 'Enter' }))).toContain('Welcome ada@example.com');
    await open('/long');
    const shot = await call('measure', { marks: false });
    expect(await call('targetAt', { x: 200, y: 300, shot })).toMatchObject({ frame: false });
    await act(call('scroll', { direction: 'down' }));
    await expect(call('targetAt', { x: 200, y: 300, shot })).rejects.toThrow('Take a new one');
  });

  test('measure lists the visible secret fields and the marks', async () => {
    await open('/form');
    const { secrets, marks, content, view } = await call('measure', { marks: true });
    expect([secrets.length, content, view.width]).toEqual([2, true, 400]);
    expect(marks.length).toBe(8);
  });
});
