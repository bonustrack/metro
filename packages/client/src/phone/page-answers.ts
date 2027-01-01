import { PHONE_TEXT_MAX } from '@metro-labs/core/phone-browser';
import { isRecord } from '@metro-labs/core/is-record';
import type { PageBox, PageCalls, PageMeasure, PagePlace, PageSpot, PageView } from './page/calls.js';

const LIST_MAX = 200;
const num = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) < 1e7 ? raw : null);
const text = (raw: unknown, max = PHONE_TEXT_MAX): string | null => (typeof raw === 'string' ? raw.slice(0, max) : null);
const flag = (raw: unknown): boolean | null => (typeof raw === 'boolean' ? raw : null);

function numbers<K extends string>(raw: unknown, keys: readonly K[]): Record<K, number> | null {
  if (!isRecord(raw)) return null;
  const found = keys.map((key) => [key, num(raw[key])] as const);
  return found.every(([, value]) => value !== null) ? Object.fromEntries(found) as Record<K, number> : null;
}

const box = (raw: unknown): PageBox | null => numbers(raw, ['x', 'y', 'width', 'height']);
const place = (raw: unknown): PagePlace | null => numbers(raw, ['atX', 'atY']);
const view = (raw: unknown): PageView | null => {
  const found = numbers(raw, ['left', 'top', 'width', 'height']);
  return found !== null && found.width >= 1 && found.height >= 1 ? found : null;
};

function list<T>(raw: unknown, read: (one: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw) || raw.length > LIST_MAX) return null;
  const found = raw.map(read).filter((one) => one !== null);
  return found.length === raw.length ? found : null;
}

function spot(raw: unknown): PageSpot | null {
  const at = numbers(raw, ['x', 'y', 'atX', 'atY']);
  if (at === null || !isRecord(raw)) return null;
  const on = (key: string): boolean => raw[key] === true;
  return { ...at, name: text(raw.name, 300) ?? '', label: text(raw.label, 300) ?? '', final: on('final'), payment: on('payment'), frame: on('frame'), script: on('script') };
}

const mark = (raw: unknown): (PageBox & { ref: string; text: string }) | null => {
  const at = box(raw);
  return at !== null && isRecord(raw) && typeof raw.ref === 'string' && /^e\d{1,7}$/.test(raw.ref) ? { ...at, ref: raw.ref, text: text(raw.text, 200) ?? '' } : null;
};

function measure(raw: unknown): PageMeasure | null {
  if (!isRecord(raw)) return null;
  const [doc, time, seen, secrets, marks] = [text(raw.doc, 40), num(raw.time), view(raw.view), list(raw.secrets, box), list(raw.marks, mark)];
  return doc === null || time === null || seen === null || secrets === null || marks === null ? null : { doc, time, view: seen, secrets, marks, content: raw.content === true, drawn: raw.drawn === true };
}

export const ANSWERS: { [K in keyof PageCalls]: (raw: unknown) => PageCalls[K]['result'] | null } = {
  page: text, part: text, read: text, find: text, still: text, click: text, drag: text, type: text, set: text, key: text, scroll: text, reveal: text, mark: text, settle: text, changes: text,
  wait: flag, landed: flag, target: spot, targetAt: spot, enter: spot, place, measure,
};
