import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { phoneCommand } from '@metro-labs/core/phone-browser';
import type { PhoneResult } from '../src/phone/phone.js';
import { Chromium, hasChromium } from './chromium.js';
import { phonePages } from './phone-pages.js';
import { PhoneRig } from './phone-rig.js';

setDefaultTimeout(60_000);

const SHOP = 'http://shop.example.com';
let site: ReturnType<typeof phonePages>;
let chromium: Chromium;
let rig: PhoneRig;

async function run(raw: Record<string, unknown>): Promise<PhoneResult> {
  const command = phoneCommand(raw);
  if (command === null) throw new Error(`bad command ${JSON.stringify(raw)}`);
  return rig.phone.run(command);
}
async function ok(raw: Record<string, unknown>): Promise<string> {
  const { ok: fine, text } = await run(raw);
  if (!fine) throw new Error(text);
  return text;
}
async function no(raw: Record<string, unknown>): Promise<string> {
  const { ok: fine, text } = await run(raw);
  if (fine) throw new Error(`it worked: ${text}`);
  return text;
}
const open = (path: string, base = SHOP): Promise<string> => ok({ action: 'open', url: `${base}${path}` });
const refOf = (text: string, name: string): string => new RegExp(`\\[(e\\d+) [^\\]]*?"${name}`).exec(text)?.[1] ?? `missing ${name} in ${text}`;
const shotOf = (text: string): string => /shot (s\d+)/.exec(text)?.[1] ?? `missing shot in ${text}`;

describe.skipIf(!hasChromium)('the phone browser on real pages', () => {
  beforeAll(() => { site = phonePages(); chromium = new Chromium(site.port); });
  afterAll(() => { chromium.stop(); site.stop(); });
  beforeEach(() => { rig = new PhoneRig(chromium); });
  afterEach(() => rig.close());

  test('open answers with the page, and a login form takes one call per step or one batch', async () => {
    const text = await open('/login');
    expect(text).toStartWith(`Opened ${SHOP}/login.\nTab t1: Sign in | ${SHOP}/login\n`);
    const done = await ok({ action: 'batch', steps: [
      { action: 'type', ref: refOf(text, 'Email'), text: 'ada@example.com' }, { action: 'type', ref: refOf(text, 'Team'), text: 'Core' },
      { action: 'set', ref: refOf(text, 'Stay'), value: 'true' }, { action: 'click', ref: refOf(text, 'Next') },
    ] });
    expect(done).toContain('4. Clicked');
    expect(done).toContain('Welcome ada@example.com');
    expect(done).toContain('Team Core, staying');
    expect(rig.prompts).toEqual([{ kind: 'site', host: 'shop.example.com' }]);
  });

  test('the cursor goes to each field and button, and Enter leaves it there', async () => {
    const text = await open('/shop');
    expect(rig.phone.view.cursor).toEqual({ kind: 'move', x: 0.5, y: 0.5 });
    const middle = JSON.parse(String(await rig.see('(() => { const { left, top, width, height } = document.querySelector("input").getBoundingClientRect(); return JSON.stringify([(left + width / 2) / innerWidth, (top + height / 2) / innerHeight]); })()'))) as number[];
    await ok({ action: 'type', ref: refOf(text, 'Search the shop'), text: 'lamp' });
    const { kind, x, y } = rig.phone.view.cursor;
    expect(kind).toBe('move');
    expect(x).toBeCloseTo(middle[0] ?? 0, 2);
    expect(y).toBeCloseTo(middle[1] ?? 0, 2);
    await ok({ action: 'key', key: 'Enter' });
    expect(rig.cursors).toHaveLength(1);
    const form = await open('/login');
    await ok({ action: 'click', ref: refOf(form, 'Next') });
    expect(rig.cursors.at(-1)?.kind).toBe('click');
  });

  test('a search moves to the results, and back returns', async () => {
    const text = await open('/shop');
    await ok({ action: 'type', ref: refOf(text, 'Search the shop'), text: 'lamp' });
    expect(await ok({ action: 'key', key: 'Enter' })).toContain('# Results for lamp');
    expect(await ok({ action: 'back' })).toContain('# Shop');
    expect(await ok({ action: 'forward' })).toContain('# Results for lamp');
    expect(await no({ action: 'forward' })).toContain('no page to go forward');
  });

  test('a screenshot covers secrets, and a tap at its pixels lands on the canvas', async () => {
    await open('/form');
    const seen = await run({ action: 'screenshot', marks: true });
    expect(seen.text).toContain('fields are covered');
    expect(rig.asked[0]?.masks.length).toBe(2);
    expect(rig.asked[0]?.marks.length).toBe(8);
    expect(Buffer.from(seen.image ?? '', 'base64').subarray(0, 3).toString('hex')).toBe('ffd8ff');
    await open('/canvas');
    const shot = await run({ action: 'screenshot' });
    const [, width, height] = /, (\d+) by (\d+) pixels/.exec(shot.text) ?? [];
    const box = await rig.see('(() => { const { left, top } = document.querySelector("canvas").getBoundingClientRect(); return JSON.stringify([left / innerWidth, top / innerHeight, innerWidth, innerHeight]); })()');
    const [left = 0, top = 0, wide = 1, high = 1] = JSON.parse(String(box)) as number[];
    const at = (x: number, y: number): { x: number; y: number } => ({ x: Math.round((left + x / wide) * Number(width)), y: Math.round((top + y / high) * Number(height)) });
    expect(await ok({ action: 'click', shot: shotOf(shot.text), ...at(225, 225) })).toContain('Hit the square');
    expect(await ok({ action: 'click', shot: shotOf(shot.text), ...at(50, 50) })).toContain('Missed');
    const to = at(200, 60);
    expect(await ok({ action: 'drag', shot: shotOf(shot.text), ...at(50, 50), toX: to.x, toY: to.y })).toContain('+ Dragged');
    rig.blank = true;
    const close = await run({ action: 'zoom', shot: shotOf(shot.text), ...at(200, 200), width: 120, height: 120 });
    expect(await ok({ action: 'click', shot: shotOf(close.text), x: 40, y: 40 })).toContain('Hit the square');
    await open('/form');
    expect(await no({ action: 'click', shot: shotOf(shot.text), x: 10, y: 10 })).toContain('Take a new one');
    expect(await no({ action: 'screenshot' })).toContain('empty picture');
  });

  test('clicks fall back to the page script when the phone has no native touch', async () => {
    rig.touches = false;
    const text = await open('/order');
    await ok({ action: 'set', ref: refOf(text, 'Size'), value: 'Large' });
    await ok({ action: 'click', ref: refOf(text, 'Olives') });
    expect(await ok({ action: 'click', ref: refOf(text, 'Add to basket') })).toContain('Added Large 1');
  });

  test('consent is asked per site, also after a redirect, and holds for reading and acting', async () => {
    rig.choose = (prompt) => (prompt.host === 'shop.example.com' ? 'read' : 'deny');
    const text = await open('/form');
    expect(await no({ action: 'type', ref: refOf(text, 'Name'), text: 'x' })).toContain('allows you only to read on shop.example.com');
    const refused = await no({ action: 'open', url: `${SHOP}/hop` });
    expect(refused).toContain('does not allow you on bank.example.net');
    expect(refused).not.toContain('Account');
    expect(await no({ action: 'screenshot' })).toContain('does not allow you');
    expect(await ok({ action: 'tabs' })).toContain('bank.example.net (not allowed yet)');
    expect(rig.prompts.map(({ host }) => host)).toEqual(['shop.example.com', 'bank.example.net']);
    expect(rig.stored).toBe('[]');
  });

  test('always is stored, and a final button is confirmed on the phone even then', async () => {
    rig.choose = ({ kind }) => (kind === 'site' ? 'always' : 'deny');
    const text = await open('/order');
    expect(rig.stored).toBe('["shop.example.com"]');
    expect(await no({ action: 'click', ref: refOf(text, 'Buy now') })).toContain('said no to "Buy now"');
    expect(await rig.see('document.getElementById("said").textContent')).toBe('');
    rig.choose = () => 'once';
    expect(await ok({ action: 'click', ref: refOf(text, 'Buy now') })).toContain('+ Bought');
    expect(rig.prompts.filter(({ kind }) => kind === 'confirm').length).toBe(2);
  });

  test('take over stops the step and every later one until give back', async () => {
    const text = await open('/slow');
    const waiting = run({ action: 'wait', text: 'never shown' });
    await Bun.sleep(200);
    rig.phone.takeOver();
    expect(await waiting).toMatchObject({ ok: false });
    expect(await no({ action: 'snapshot' })).toContain('tap Give back');
    await rig.see('document.body.insertAdjacentHTML("beforeend", "<p>Signed in</p>")');
    rig.phone.giveBack();
    const after = await ok({ action: 'click', ref: refOf(text, 'Load') });
    expect(after).toContain('gave it back');
    expect(after).toContain('Signed in');
  });

  test('an address the person types takes control and opens in the same tab', async () => {
    await open('/shop');
    rig.phone.visit(`${SHOP}/order`);
    expect(rig.phone.view.control).toBe('person');
    await rig.phone.active?.ready;
    expect(await no({ action: 'snapshot' })).toContain('tap Give back');
    rig.phone.giveBack();
    expect(await ok({ action: 'snapshot' })).toContain('/order');
    rig.phone.visit('http://192.168.1.1/');
    expect(rig.phone.view.tabs).toMatchObject([{ error: 'The page could not be loaded: only public web pages open here.' }]);
  });

  test('a tab the person adds takes control, and the agent opens its next page there', async () => {
    await open('/shop');
    rig.phone.newTab();
    expect(rig.phone.view).toMatchObject({ control: 'person', active: 't2', tabs: [{ id: 't1' }, { id: 't2', url: '', visit: { url: '' } }] });
    rig.phone.giveBack();
    expect(await ok({ action: 'open', url: `${SHOP}/order` })).toContain('Tab t2 (2 open)');
    rig.phone.progress('t2', 0.5);
    expect(rig.phone.view.tabs[1]).toMatchObject({ progress: 0.5, canGoForward: false });
    for (let i = 0; i < 4; i += 1) rig.phone.newTab();
    expect(rig.phone.view.tabs.length).toBe(4);
  });

  test('a new tab opens beside the page, tabs are capped and refs stay with their tab', async () => {
    const text = await open('/tabs');
    const next = await ok({ action: 'click', ref: refOf(text, 'New tab') });
    expect(next).toContain('Tab t2 (2 open): Account');
    expect(await no({ action: 'click', ref: refOf(text, 'New tab') })).toContain('from another tab');
    expect(await ok({ action: 'switch', tab: 't1' })).toContain('Tab t1 (2 open): Links');
    await ok({ action: 'open', url: `${SHOP}/shop`, newTab: true });
    await ok({ action: 'open', url: `${SHOP}/order`, newTab: true });
    expect(await no({ action: 'open', url: `${SHOP}/login`, newTab: true })).toContain('4 tabs are open');
    expect(await ok({ action: 'close', tab: 't2' })).toContain('t4 (active): Pizza');
    expect(await no({ action: 'switch', tab: 't2' })).toContain('no tab t2');
  });

  test('a batch stops at a failure and at another site, and says what did not run', async () => {
    const text = await open('/tabs');
    const other = refOf(text, 'Other site');
    const stale = await run({ action: 'batch', steps: [{ action: 'scroll', direction: 'down' }, { action: 'click', ref: 'e999' }, { action: 'read' }] });
    expect(stale.ok).toBe(false);
    expect(stale.text).toContain('2. click failed: e999 is not on this page');
    expect(stale.text).toEndWith('Not run: read.');
    const seen = await run({ action: 'batch', steps: [{ action: 'screenshot' }, { action: 'click', ref: 'e999' }] });
    expect(seen).toEqual({ ok: false, text: expect.stringMatching(/2\. click failed: [^]*The picture was left out because the batch did not finish/), image: undefined });
    await rig.see('document.querySelectorAll("a")[1].href = "http://bank.example.net/form"');
    const moved = await run({ action: 'batch', steps: [{ action: 'click', ref: other }, { action: 'read' }] });
    expect(moved.text).toContain('now on another site');
    expect(moved.text).toEndWith('Not run: read.');
    expect(rig.prompts.length).toBe(2);
  });

  test('a message box, a missing page and refused addresses say what to do', async () => {
    const text = await open('/alert');
    expect(await no({ action: 'click', ref: refOf(text, 'Warn') })).toMatch(/message box \(alert\) on the phone: "Careful"\. Only the person can answer it/);
    await rig.send('Page.handleJavaScriptDialog', { accept: true });
    expect(await open('/nothing')).toContain('# Not found');
    for (const url of ['http://127.0.0.1/', 'http://user:pw@shop.example.com/', 'http://10.0.0.1/', 'http://box.local/']) expect(await no({ action: 'open', url })).toContain('Only public http and https pages');
    expect(rig.phone.mayLoad('t1', 'intent://x#Intent;end', true)).toBe(false);
    expect(await ok({ action: 'snapshot' })).toContain('blocked a link to intent://x');
    rig.phone.blocked('t1');
    expect(await ok({ action: 'snapshot' })).toContain('blocked a download');
  });

  test('a click that comes late is in the answer, and a touch without a click still ends', async () => {
    rig.late = 800;
    const text = await open('/press');
    expect(await ok({ action: 'click', ref: refOf(text, 'Save') })).toContain('Saved');
    expect(await ok({ action: 'click', ref: refOf(text, 'Pad') })).toContain('Padded');
  });

  test('wait for text, long press, scroll and find answer in one call each', async () => {
    const text = await open('/slow');
    expect(await ok({ action: 'press', ref: refOf(text, 'Load') })).toContain('Long-pressed');
    await rig.see('document.getElementById("go").click()');
    expect(await ok({ action: 'wait', text: 'finished' })).toContain('The text is on the page.');
    const long = await open('/long');
    expect(long).toContain('Truncated');
    expect(await ok({ action: 'scroll', direction: 'down', pixels: 4000 })).toContain('The view now starts at: Paragraph');
    await ok({ action: 'scroll', direction: 'down', pixels: 4000 });
    expect(await ok({ action: 'scroll', direction: 'down', pixels: 4000 })).toMatch(/Paragraph \d+ [^]*Truncated: \d+ lines above/);
    const found = await ok({ action: 'find', text: 'paragraph 599' });
    expect(found).toContain('1 found');
  });
});
