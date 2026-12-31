import { webPage } from './egress.js';
import { isRecord } from '@metro-labs/core/is-record';
import type { BrowserCommand } from '@metro-labs/core/chat-tools';

export interface Page {
  refs: Map<string, number>;
  send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface Reply {
  text: string;
  image?: string;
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

function center(coords: unknown): { x: number; y: number } {
  if (!Array.isArray(coords) || coords.length !== 8 || !coords.every(Number.isFinite)) throw new Error('No visible box');
  const [x, y, , , right, bottom] = coords.map(Number);
  if (x === undefined || y === undefined || right === undefined || bottom === undefined) throw new Error('No center');
  return { x: (x + right) / 2, y: (y + bottom) / 2 };
}

async function interact({ refs, send }: Page, command: Extract<BrowserCommand, { ref: string }>): Promise<void> {
  const backendNodeId = refs.get(command.ref);
  if (!backendNodeId) throw new Error('Unknown reference');
  await send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
  if (command.action === 'type') {
    const { node } = await send('DOM.describeNode', { backendNodeId });
    if (!isRecord(node)) throw new Error('Not a text field');
    const attrs = node.attributes;
    if (Array.isArray(attrs) && attrs.some((attr, i) => i % 2 === 0 && attr === 'type' && !/^(text|search|email|url|tel|number)$/i.test(String(attrs[i + 1])))) throw new Error('Protected field');
    await send('DOM.focus', { backendNodeId });
    await send('Input.insertText', { text: command.text });
  } else {
    const { model } = await send('DOM.getBoxModel', { backendNodeId });
    const point = center(isRecord(model) ? model.border : null);
    const event = { ...point, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { ...event, type: 'mousePressed' });
    await send('Input.dispatchMouseEvent', { ...event, type: 'mouseReleased' });
  }
}

export async function control(page: Page, command: BrowserCommand): Promise<Reply> {
  switch (command.action) {
    case 'snapshot': return snapshot(page);
    case 'screenshot': return screenshot(page);
    case 'click':
    case 'type': await interact(page, command); break;
    case 'key': await press(page, command.key); break;
    case 'scroll': await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 32, y: 32, deltaY: command.pixels, deltaX: 0 }); break;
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
