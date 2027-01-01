import { isRecord } from './is-record.js';

export const BROWSER_TOOL = 'browser';
export const PHONE_BROWSER_TOOL = 'phone_browser';
const PRIVATE_STEPS: readonly unknown[] = [BROWSER_TOOL, PHONE_BROWSER_TOOL].flatMap((name) => [name, `mcp__metro__${name}`]);
export const isBrowserTool = (name: unknown): boolean => PRIVATE_STEPS.includes(name);
export const BROWSER_PATH = '/api/chat/browser';
export const BROWSER_ACTIONS = ['open', 'navigate', 'snapshot', 'screenshot', 'click', 'type', 'key', 'scroll', 'back', 'wait', 'close'] as const;
export const BROWSER_KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space'] as const;

export type BrowserCommand =
  | { action: 'open' | 'navigate'; url: string }
  | { action: 'snapshot' | 'screenshot' | 'back' | 'close' }
  | { action: 'click'; ref: string }
  | { action: 'type'; ref: string; text: string }
  | { action: 'key'; key: typeof BROWSER_KEYS[number] }
  | { action: 'scroll'; pixels: number }
  | { action: 'wait'; ms: number };

export const bounded = (raw: unknown, max: number): raw is number => typeof raw === 'number' && Number.isInteger(raw) && Math.abs(raw) <= max;

function inputOf(value: Record<string, unknown>): BrowserCommand | null {
  const { action, key, pixels, ms } = value;
  if (action === 'wait' && bounded(ms, 5000) && ms > 0) return { action, ms };
  if (action === 'scroll' && bounded(pixels, 4000)) return { action, pixels };
  const code = BROWSER_KEYS.find((one) => one === key);
  if (action === 'key' && code !== undefined) return { action, key: code };
  return elementOf(value);
}

export const elementRef = (raw: unknown): raw is string => typeof raw === 'string' && /^[a-z0-9-]{1,32}$/.test(raw);

function elementOf({ action, ref, text }: Record<string, unknown>): BrowserCommand | null {
  if (!elementRef(ref)) return null;
  if (action === 'click') return { action, ref };
  return action === 'type' && typeof text === 'string' && text.length <= 4000 ? { action, ref, text } : null;
}

function commandOf(value: Record<string, unknown>): BrowserCommand | null {
  const { action, url } = value;
  if (action === 'close' || action === 'snapshot' || action === 'screenshot' || action === 'back') return { action };
  if (action !== 'open' && action !== 'navigate') return inputOf(value);
  return typeof url === 'string' && url.length <= 4096 && /^https?:\/\//i.test(url) ? { action, url } : null;
}

export function browserCommand(value: unknown): BrowserCommand | null {
  if (!isRecord(value)) return null;
  const command = commandOf(value);
  return command !== null && Object.keys(value).length === Object.keys(command).length ? command : null;
}

export const BROWSER_CURSOR_MS = 200;
const CURSOR_KINDS = ['move', 'click', 'type', 'scroll'] as const;

export interface BrowserCursor {
  kind: typeof CURSOR_KINDS[number];
  x: number;
  y: number;
  width: number;
  height: number;
}

const finite = (raw: unknown): raw is number => Number.isFinite(raw);

export function browserCursor(value: unknown): BrowserCursor | null {
  if (!isRecord(value)) return null;
  const { x, y, width, height } = value;
  const kind = CURSOR_KINDS.find((one) => one === value.kind);
  if (kind === undefined || !finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
  return width > 0 && height > 0 ? { kind, x, y, width, height } : null;
}
