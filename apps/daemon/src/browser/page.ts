import { isRecord } from '@metro-labs/core/is-record';
import type { BrowserCursor } from '@metro-labs/core/browser';
import type { BrowserCommand } from '@metro-labs/core/chat-tools';
import { webPage } from '@metro-labs/core/public-host';
import { nextFrames, wheelPoint, type Point } from './in-page.js';
import { VIEWPORT } from './pipe.js';

export interface Page {
  refs: Map<string, number>;
  send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  point: (kind: BrowserCursor['kind'], at: Point) => Promise<void>;
  cursor: () => Point | null;
}

export interface Reply {
  text: string;
  image?: string;
  failed?: true;
}

const field = (value: unknown): string => isRecord(value) && typeof value.value === 'string' ? value.value : '';
const valueOf = (value: unknown): string => field(value).replace(/\s+/g, ' ').slice(0, 400);
const ignored = new Set(['', 'none', 'generic', 'InlineTextBox', 'LineBreak']);

const visible = (node: unknown): node is Record<string, unknown> => isRecord(node) && node.ignored !== true;

async function snapshot({ send, refs }: Page): Promise<Reply> {
  const { nodes } = await send('Accessibility.getFullAXTree');
  if (!Array.isArray(nodes)) throw new Error('No accessibility tree');
  refs.clear();
  const prefix = crypto.randomUUID().slice(0, 5);
  let text = '';
  for (const node of nodes) {
    if (!visible(node)) continue;
    const role = field(node.role);
    if (ignored.has(role)) continue;
    const ref = `${prefix}-${String(refs.size + 1)}`;
    if (typeof node.backendDOMNodeId === 'number') refs.set(ref, node.backendDOMNodeId);
    text += `${refs.has(ref) ? `[${ref}] ` : ''}${role} ${valueOf(node.name)}\n`;
    if (text.length > 48_000 || refs.size >= 800) return { text: `${text.slice(0, 48_000)}\nSnapshot truncated.` };
  }
  return { text: text || 'No accessible content.' };
}

async function screenshot({ send }: Page): Promise<Reply> {
  const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 75, captureBeyondViewport: false });
  if (typeof data !== 'string' || data.length > 5_000_000) throw new Error('Screenshot unavailable');
  return { text: 'Visible page', image: data };
}

const keyCodes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34, Space: 32 };

async function press({ send }: Page, code: keyof typeof keyCodes): Promise<void> {
  const key = code === 'Space' ? ' ' : code;
  const fields = { key, code, windowsVirtualKeyCode: keyCodes[code] };
  const text = code === 'Space' ? ' ' : code === 'Enter' ? '\r' : '';
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...fields, text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...fields });
}

function center(coords: unknown): Point {
  if (!Array.isArray(coords) || coords.length !== 8 || !coords.every(Number.isFinite)) throw new Error('No visible box');
  const [x, y, , , right, bottom] = coords.map(Number);
  if (x === undefined || y === undefined || right === undefined || bottom === undefined) throw new Error('No center');
  return { x: (x + right) / 2, y: (y + bottom) / 2 };
}

async function placeOf({ send }: Page, backendNodeId: number): Promise<Point> {
  const { model } = await send('DOM.getBoxModel', { backendNodeId });
  return center(isRecord(model) ? model.border : null);
}

type Read = (known?: Point) => Promise<Point>;

const STILL_MS = 1000;

function still({ send }: Page, read: () => Promise<Point>): Read {
  const until = Date.now() + STILL_MS;
  return async (known) => {
    let last = known;
    let at = await read();
    while ((at.x !== last?.x || at.y !== last.y) && Date.now() < until) {
      await nextFrames(send);
      last = at;
      at = await read();
    }
    return at;
  };
}

async function click(page: Page, seen: Point, place: Read): Promise<void> {
  await page.point('move', seen);
  const over = await place(seen);
  await page.send('Input.dispatchMouseEvent', { ...over, type: 'mouseMoved' });
  const at = await place(over);
  await page.point('click', at);
  const event = { ...at, button: 'left', clickCount: 1 };
  await page.send('Input.dispatchMouseEvent', { ...event, type: 'mousePressed' });
  await page.send('Input.dispatchMouseEvent', { ...event, type: 'mouseReleased' });
}

async function type(page: Page, backendNodeId: number, seen: Point, text: string): Promise<void> {
  const { node } = await page.send('DOM.describeNode', { backendNodeId });
  if (!isRecord(node)) throw new Error('Not a text field');
  const attrs = node.attributes;
  if (Array.isArray(attrs) && attrs.some((attr, i) => i % 2 === 0 && attr === 'type' && !/^(text|search|email|url|tel|number)$/i.test(String(attrs[i + 1])))) throw new Error('Protected field');
  await page.point('type', seen);
  await page.send('DOM.focus', { backendNodeId });
  await page.send('Input.insertText', { text });
}

async function interact(page: Page, command: Extract<BrowserCommand, { ref: string }>): Promise<void> {
  const backendNodeId = page.refs.get(command.ref);
  if (!backendNodeId) throw new Error('Unknown reference');
  const place = still(page, () => placeOf(page, backendNodeId));
  const before = await place();
  await page.send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
  const seen = await place(before);
  await (command.action === 'type' ? type(page, backendNodeId, seen, command.text) : click(page, seen, place));
}

const CENTRE: Point = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };

const inside = ({ x, y }: Point): boolean => x >= 0 && y >= 0 && x < VIEWPORT.width && y < VIEWPORT.height;

async function scroll(page: Page, deltaY: number): Promise<void> {
  const { x, y } = page.cursor() ?? CENTRE;
  const natural = inside({ x, y }) ? { x, y } : CENTRE;
  const at = await still(page, () => wheelPoint(page.send, natural, CENTRE))();
  await page.point('scroll', at);
  await page.send('Input.dispatchMouseEvent', { ...at, type: 'mouseWheel', deltaY, deltaX: 0 });
}

export async function control(page: Page, command: BrowserCommand): Promise<Reply> {
  switch (command.action) {
    case 'snapshot': return snapshot(page);
    case 'screenshot': return screenshot(page);
    case 'click':
    case 'type': await interact(page, command); break;
    case 'key': await press(page, command.key); break;
    case 'scroll': await scroll(page, command.pixels); break;
    case 'wait': await new Promise((resolve) => setTimeout(resolve, command.ms)); break;
    default: return move(page, command);
  }
  return { text: 'Done.' };
}

async function move(page: Page, command: Extract<BrowserCommand, { url: string } | { action: 'back' | 'close' | 'snapshot' | 'screenshot' }>): Promise<Reply> {
  switch (command.action) {
    case 'back': return back(page);
    case 'close': throw new Error('Already closed');
    case 'open':
    case 'navigate': {
      page.refs.clear();
      const result = await page.send('Page.navigate', { url: command.url });
      if (result.errorText) throw new Error('Navigation failed');
      break;
    }
  }
  return { text: 'Done.' };
}

async function back(page: Page): Promise<Reply> {
  const { currentIndex, entries } = await page.send('Page.getNavigationHistory');
  const entry: unknown = typeof currentIndex === 'number' && Array.isArray(entries) ? entries[currentIndex - 1] : null;
  if (!isRecord(entry) || !webPage(entry.url)) throw new Error('No previous page');
  page.refs.clear();
  await page.send('Page.navigateToHistoryEntry', { entryId: entry.id });
  return { text: 'Done.' };
}
