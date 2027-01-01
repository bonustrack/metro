import { afterEach, describe, expect, test } from 'bun:test';
import { webPage } from '@metro-labs/core/public-host';
import { Browsers } from '../src/browser/browsers.ts';
import { publicAddress } from '../src/browser/egress.ts';
import type { Point } from '../src/browser/in-page.ts';
import { control, type Page } from '../src/browser/page.ts';
import { Tab, type BrowserSession } from '../src/browser/session.ts';
import { ChatLive } from '../src/chat/live.ts';
import { until } from './chat-rig.ts';

const actor = { chat: 'chat0000001', stream: 'stream00001', by: 'user_01ALICE' };
const open = { action: 'open' as const, url: 'https://example.com/' };
const snapshot = { action: 'snapshot' as const };
const workers: Browsers[] = [];

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.stop();
});

function rig(over: Partial<ConstructorParameters<typeof Browsers>[0]> = {}) {
  const live = new ChatLive();
  const state = { starts: 0, stops: 0, actions: 0, allowed: true };
  const session: BrowserSession = {
    run: () => { state.actions += 1; return Promise.resolve({ text: 'Done.' }); },
    watch: () => { throw new Error('No watcher expected'); },
    stop: () => { state.stops += 1; return Promise.resolve(); },
  };
  const browsers = new Browsers({
    show: (chat, id) => { live.browser(chat, id); },
    allowed: () => Promise.resolve(state.allowed),
    start: () => { state.starts += 1; return Promise.resolve(session); },
    ...over,
  });
  workers.push(browsers);
  return { browsers, state, live, session };
}

describe('a browser owned by one active chat stream', () => {
  test('one browser per chat, bound to its writer and stream, and only an id in the live view', async () => {
    const { browsers, live, state } = rig();
    const changed = live.watch(actor.chat, 0, 2000);
    await browsers.run(actor, open);
    const view = await changed;
    expect(view).toEqual({ seq: 1, alive: false, workers: [], post: null, browser: expect.stringMatching(/^[\w-]{11}$/) });
    await browsers.run(actor, snapshot);
    for (const other of [{ ...actor, stream: 'stream00002' }, { ...actor, by: 'user_01BOB' }]) {
      await expect(browsers.run(other, snapshot)).rejects.toThrow('No browser');
      await expect(browsers.run(other, { action: 'close' })).rejects.toThrow('No browser');
    }
    await expect(browsers.run({ ...actor, chat: 'chat0000002' }, snapshot)).rejects.toThrow('No browser');
    browsers.endStream('stream00002');
    expect(state).toMatchObject({ starts: 1, actions: 2, stops: 0 });
    browsers.endStream(actor.stream);
    await browsers.close(actor.chat);
    expect(live.view(actor.chat)).toEqual({ seq: 2, alive: false, workers: [], post: null });
    expect(state.stops).toBe(1);
  });

  test('refused or failed checks never start a browser and a revoked writer cannot act again', async () => {
    const { browsers, state, live } = rig();
    state.allowed = false;
    await expect(browsers.run(actor, open)).rejects.toThrow();
    expect(state.starts).toBe(0);
    state.allowed = true;
    await browsers.run(actor, open);
    state.allowed = false;
    await expect(browsers.run(actor, snapshot)).rejects.toThrow();
    expect(state).toMatchObject({ actions: 1, stops: 1 });
    expect(live.view(actor.chat).browser).toBeUndefined();
    const offline = rig({ allowed: () => Promise.reject(new Error('offline')) });
    await expect(offline.browsers.run(actor, open)).rejects.toThrow('No browser');
    expect(offline.state.starts).toBe(0);
  });

  test('a writer losing access without another action and an idle browser are both cleaned up', async () => {
    for (const timing of [{ idleMs: 40 }, { checkMs: 40 }]) {
      const { browsers, state, live } = rig(timing);
      await browsers.run(actor, open);
      state.allowed = false;
      await until(() => state.stops === 1);
      expect(live.view(actor.chat).browser).toBeUndefined();
    }
  });

  test('there is a server cap and shutdown is final and idempotent', async () => {
    const { browsers, state } = rig();
    await browsers.run(actor, open);
    await browsers.run({ ...actor, chat: 'chat0000002', stream: 'stream00002' }, open);
    await expect(browsers.run({ ...actor, chat: 'chat0000003' }, open)).rejects.toThrow('Two chats');
    await Promise.all([browsers.stop(), browsers.stop()]);
    await expect(browsers.run(actor, open)).rejects.toThrow();
    expect(state).toMatchObject({ starts: 2, stops: 2 });
  });

  test('ending the stream during startup stops the child without publishing a session', async () => {
    const pending = Promise.withResolvers<BrowserSession>();
    let started = false;
    const { browsers, state, live, session } = rig({ start: () => { started = true; return pending.promise; } });
    const opening = browsers.run(actor, open);
    await until(() => started);
    await expect(browsers.run(actor, snapshot)).rejects.toThrow('previous browser action');
    browsers.endStream(actor.stream);
    pending.resolve(session);
    await expect(opening).rejects.toThrow('No browser');
    expect(state).toMatchObject({ actions: 0, stops: 1 });
    expect(live.view(actor.chat).seq).toBe(0);
  });
});

test('a headless tab reads the title at load and ignores late replies from the previous document', async () => {
  const titles: string[] = [];
  const target = { targetId: 'page1', type: 'page', url: open.url };
  const pending = Promise.withResolvers<Record<string, unknown>>();
  const tab = new Tab({
    attach: () => Promise.resolve(target.targetId),
    send: (method) => method === 'Target.getTargetInfo' ? pending.promise : Promise.resolve({}),
  }, () => { throw new Error('Unexpected close'); });
  tab.cast.location = (_url, title) => { titles.push(title); };
  await tab.start();
  const navigate = (url: string): void => { tab.event('Page.frameNavigated', { frame: { url } }); };
  navigate(open.url);
  tab.event('Page.loadEventFired', {});
  pending.resolve({ targetInfo: { ...target, title: 'Example Domain' } });
  await pending.promise;
  tab.event('Target.targetInfoChanged', { targetInfo: { ...target, title: 'example.com' } });
  expect(titles).toEqual(['example.com', 'Example Domain']);
  tab.event('Page.loadEventFired', {});
  navigate('https://example.org/');
  await pending.promise;
  expect(titles.at(-1)).toBe('example.org');
});

describe('public web only', () => {
  test('local and non-web URLs, credentials and custom ports never launch', async () => {
    const { browsers, state } = rig();
    for (const url of ['file:///tmp/a', 'data:text/plain,hi', 'javascript:1', 'https://a:b@example.com', 'https://example.com:8443', 'http://localhost', 'http://a.local', 'http://127.1/', 'http://0x7f000001/', 'http://[::1]/', 'http://[::ffff:10.1.2.3]/', 'http://169.254.169.254/', 'http://168.63.129.16/']) {
      expect(webPage(url)).toBeNull();
      await expect(browsers.run(actor, { ...open, url })).rejects.toThrow('public HTTP');
    }
    expect(state.starts).toBe(0);
  });

  test('rejects mixed answers, pins a checked public IP, checks again on the next connection', async () => {
    const good = { family: 4, address: '93.184.216.34' };
    let records = [good];
    const request = (): Promise<string> => publicAddress('example.com', () => Promise.resolve(records));
    expect(await request()).toBe(good.address);
    for (const address of ['192.168.1.1', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '168.63.129.16', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) {
      records = [good, { family: address.includes(':') ? 6 : 4, address }];
      await expect(request()).rejects.toThrow('public');
    }
    records = [];
    await expect(request()).rejects.toThrow('public');
  });
});

test('snapshot refs expire, input values stay out of the tree, password and file fields are not typed into', async () => {
  const calls: string[] = [];
  let type = 'password';
  const page: Page = { refs: new Map(), cursor: () => null, point: () => { calls.push('point'); return Promise.resolve(); }, send: (method) => {
    calls.push(method);
    if (method === 'DOM.getBoxModel') return Promise.resolve({ model: { border: [0, 0, 8, 0, 8, 4, 0, 4] } });
    if (method === 'Accessibility.getFullAXTree') return Promise.resolve({ nodes: [{ role: { value: 'textbox' }, name: { value: 'Search' }, value: { value: 'private' }, backendDOMNodeId: 4 }] });
    if (method === 'DOM.describeNode') return Promise.resolve({ node: { attributes: ['type', type] } });
    return Promise.resolve({});
  } };
  const result = await control(page, snapshot);
  const ref = [...page.refs.keys()][0] ?? '';
  expect(result.text.trim()).toBe(`[${ref}] textbox Search`);
  const input = { action: 'type' as const, ref, text: 'Geneva' };
  await expect(control(page, input)).rejects.toThrow('Protected field');
  type = 'file';
  await expect(control(page, input)).rejects.toThrow('Protected field');
  expect(calls).not.toContain('Input.insertText');
  expect(calls).not.toContain('point');
  type = 'search';
  await control(page, input);
  expect(calls.at(-1)).toBe('Input.insertText');
  await control(page, open);
  await expect(control(page, input)).rejects.toThrow('Unknown reference');
});

describe('the mouse', () => {
  const box = (left: number, top = 40) => ({ model: { border: [left, top, left + 60, top, left + 60, top + 20, left, top + 20] } });
  const press = (at: Point) => ({ ...at, button: 'left', clickCount: 1 });

  function mouse(answers: Partial<Record<string, (params: Record<string, unknown>) => Record<string, unknown>>>) {
    const shown: unknown[] = [];
    const state: { cursor: Point | null } = { cursor: null };
    const page: Page = {
      refs: new Map([['a-1', 4]]),
      cursor: () => state.cursor,
      point: (kind, at) => { shown.push([kind, at]); state.cursor = at; return Promise.resolve(); },
      send: (method, params = {}) => {
        if (method === 'Input.dispatchMouseEvent') shown.push(params);
        return Promise.resolve(answers[method]?.(params) ?? {});
      },
    };
    return { page, shown, state };
  }

  test('the cursor shows the exact points the mouse uses, before it presses, and nothing of what is typed', async () => {
    const { page, shown } = mouse({
      'DOM.getBoxModel': () => box(shown.length ? 140 : 100),
      'DOM.describeNode': () => ({ node: { attributes: ['value', 'private'] } }),
    });
    await control(page, { action: 'click', ref: 'a-1' });
    const [first, at] = [{ x: 130, y: 50 }, { x: 170, y: 50 }];
    expect(shown.splice(0)).toEqual([['move', first], { ...at, type: 'mouseMoved' }, ['click', at], { ...press(at), type: 'mousePressed' }, { ...press(at), type: 'mouseReleased' }]);
    await control(page, { action: 'type', ref: 'a-1', text: 'Geneva' });
    expect(shown.splice(0)).toEqual([['type', first]]);
    await control(page, { action: 'key', key: 'Enter' });
    await control(page, open);
    expect(shown).toEqual([]);
  });

  test('a click waits for a page that still scrolls, before and after it brings the target into view', async () => {
    const tops = [640, 240, 40, 40, 300, 340, 340];
    const steps: string[] = [];
    const { page, shown } = mouse({
      'DOM.getBoxModel': () => { steps.push('read'); return box(100, tops.length > 1 ? tops.shift() : tops[0]); },
      'DOM.scrollIntoViewIfNeeded': () => { steps.push('into view'); return {}; },
      'Runtime.evaluate': () => { steps.push('frames'); return {}; },
    });
    await control(page, { action: 'click', ref: 'a-1' });
    expect(steps.join(', ')).toBe('read, frames, read, frames, read, frames, read, into view, read, frames, read, frames, read, read, read');
    expect(shown[0]).toEqual(['move', { x: 130, y: 350 }]);
    expect(shown.at(-1)).toEqual({ ...press({ x: 130, y: 350 }), type: 'mouseReleased' });
  });

  test('a target that never rests is pressed at its latest place after one second', async () => {
    let left = 0;
    const { page, shown } = mouse({ 'DOM.getBoxModel': () => box(left += 1) });
    page.send = ((send) => async (method, params) => {
      if (method === 'Runtime.evaluate') await Bun.sleep(20);
      return send(method, params);
    })(page.send);
    const started = Date.now();
    await control(page, { action: 'click', ref: 'a-1' });
    expect(Date.now() - started).toBeWithin(950, 1500);
    expect(shown.at(-1)).toEqual({ ...press({ x: left + 30, y: 50 }), type: 'mouseReleased' });
  });

  test('the wheel turns at the cursor or the centre, or where the page says that it scrolls, and the cursor shows it', async () => {
    const asked: string[] = [];
    let answer: unknown;
    const { page, shown, state } = mouse({ 'Runtime.evaluate': ({ expression }) => { asked.push(String(expression)); return { result: { value: answer } }; } });
    const wheel = async (at: Point): Promise<void> => {
      await control(page, { action: 'scroll', pixels: 300 });
      expect(shown.splice(0)).toEqual([['scroll', at], { ...at, type: 'mouseWheel', deltaY: 300, deltaX: 0 }]);
    };
    const centre = { x: 640, y: 400 };
    await wheel(centre);
    state.cursor = { x: 170, y: 50 };
    await wheel(state.cursor);
    expect(asked.at(-1)).toEndWith('({"x":170,"y":50}, {"x":640,"y":400})');
    for (const outside of [{ x: 1280, y: 50 }, { x: 170, y: -1 }]) {
      state.cursor = outside;
      await wheel(centre);
    }
    answer = { x: 60, y: 220 };
    await wheel({ x: 60, y: 220 });
    answer = { x: 'left' };
    await wheel({ x: 60, y: 220 });
    page.send = ((send) => (method, params) => method === 'Page.getFrameTree' ? Promise.reject(new Error('Gone')) : send(method, params))(page.send);
    await wheel({ x: 60, y: 220 });
  });
});
