import { isRecord } from './is-record.js';

export const BROWSER_TOOL = 'browser';
export const isBrowserTool = (name: unknown): boolean => name === BROWSER_TOOL || name === `mcp__metro__${BROWSER_TOOL}`;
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

const bounded = (raw: unknown, max: number): raw is number => typeof raw === 'number' && Number.isInteger(raw) && Math.abs(raw) <= max;

function inputOf(value: Record<string, unknown>): BrowserCommand | null {
  const { action, key, pixels, ms } = value;
  if (action === 'wait' && bounded(ms, 5000) && ms > 0) return { action, ms };
  if (action === 'scroll' && bounded(pixels, 4000)) return { action, pixels };
  const code = BROWSER_KEYS.find((one) => one === key);
  if (action === 'key' && code !== undefined) return { action, key: code };
  return elementOf(value);
}

function elementOf({ action, ref, text }: Record<string, unknown>): BrowserCommand | null {
  if (typeof ref !== 'string' || !/^[a-z0-9-]{1,32}$/.test(ref)) return null;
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
