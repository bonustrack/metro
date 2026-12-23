import { useEffect } from 'react';
import { Platform } from 'react-native';
import { isRecord } from '@metro-labs/client/read';
import { useIsTouch } from './media.js';
import { useStable } from './use-stable.js';
import { dialogOpen, plainKey } from './list-keys.js';

interface MenuPress {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target: unknown;
}

interface Tagged {
  getAttribute: (name: string) => unknown;
}

interface Placed {
  closest: (selector: string) => unknown;
}

interface Owner {
  readonly current: unknown;
}

export const TOGGLE = 'Toggle';

const IME_KEY = 229;
const DIALOG = '[aria-modal="true"]';
const PRESSED: Record<string, ReadonlySet<string>> = { Enter: new Set(['button', 'switch']), ' ': new Set(['button']) };

const tagged = (target: unknown): target is Tagged => isRecord(target) && typeof target.getAttribute === 'function';

const placed = (node: unknown): node is Placed => isRecord(node) && typeof node.closest === 'function';

function roleOf(target: unknown): string | null {
  const role = tagged(target) ? target.getAttribute('role') : null;
  return typeof role === 'string' ? role : null;
}

const composing = (press: MenuPress): boolean => press.isComposing === true || press.keyCode === IME_KEY;

function elsewhere(target: unknown, own: unknown): boolean {
  if (!placed(own) || !placed(target)) return false;
  const theirs = target.closest(DIALOG);
  return theirs !== null && theirs !== own.closest(DIALOG);
}

export function menuKey(press: MenuPress, own: unknown = null): string | null {
  const key = plainKey(press);
  if (key === null || composing(press) || elsewhere(press.target, own)) return null;
  const role = roleOf(press.target);
  if (role !== null && PRESSED[key]?.has(role) === true) return null;
  return key === ' ' && role === 'switch' ? TOGGLE : key;
}

const OPTION = '[data-testid="model-option"]:not([aria-disabled="true"])';
const NEXT = '[data-testid="all-models"]';
const EFFORT = '[data-testid="model-effort"]';
const SEARCH = 'input';

export function useModelShortcut(toggle: () => void, open: boolean): void {
  const onToggle = useStable(toggle);
  const touch = useIsTouch();
  useEffect(() => {
    if (touch || typeof window === 'undefined') return undefined;
    const down = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || composing(event) || event.altKey || !event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'm') return;
      if (!open && dialogOpen(document)) return;
      event.preventDefault();
      event.stopPropagation();
      onToggle();
    };
    window.addEventListener('keydown', down, true);
    return () => { window.removeEventListener('keydown', down, true); };
  }, [onToggle, open, touch]);
}

function focus(node: HTMLElement | undefined | null): void {
  node?.focus({ preventScroll: true });
  node?.scrollIntoView({ block: 'nearest' });
}

export type Destination = 'selected' | 'search' | 'all' | 'effort' | number;

const TARGET = { selected: `${OPTION}[aria-pressed="true"]`, search: SEARCH, all: NEXT, effort: EFFORT };

export function focusModel(owner: Owner, to: Destination): void {
  if (Platform.OS !== 'web') return;
  requestAnimationFrame(() => {
    const panel = owner.current;
    if (!(panel instanceof HTMLElement)) return;
    const first = panel.querySelector<HTMLElement>(`${OPTION},${NEXT},${EFFORT}`);
    const target = typeof to === 'number' ? panel.querySelectorAll<HTMLElement>(OPTION)[to] : panel.querySelector<HTMLElement>(TARGET[to]);
    focus(target ?? first ?? panel);
  });
}

export function nextIndex(at: number, count: number, by: number, search: boolean): number {
  if (at < 0) return by > 0 ? 0 : count - 1;
  if (at === 0 && by < 0 && search) return -1;
  return (at + by + count) % count;
}

export function focusExpanded(owner: Owner): void {
  const panel = owner.current;
  if (Platform.OS === 'web' && panel instanceof HTMLElement) focus(panel.querySelector<HTMLElement>(`${OPTION}[aria-expanded="true"]`));
}

const atRow = (rows: HTMLElement[], target: HTMLElement): number => rows.findIndex((row) => row === target || row.parentElement?.contains(target));

function navigate(panel: HTMLElement, target: HTMLElement, key: string): boolean {
  const search = panel.querySelector<HTMLInputElement>(SEARCH);
  if (search !== null && key === '/' && target !== search) {
    focus(search);
    return true;
  }
  if (key === 'Enter' && target === search) {
    if (search.value.trim() !== '') panel.querySelector<HTMLElement>(OPTION)?.click();
    return true;
  }
  if (!['ArrowUp', 'ArrowDown'].includes(key)) return false;
  return moveRow(panel, target, key, search);
}

function moveRow(panel: HTMLElement, target: HTMLElement, key: string, search: HTMLInputElement | null): boolean {
  const rows = Array.from(panel.querySelectorAll<HTMLElement>(`${OPTION},${NEXT}`));
  if (rows.length === 0) return false;
  const at = atRow(rows, target);
  const next = nextIndex(at, rows.length, key === 'ArrowDown' ? 1 : -1, search !== null);
  focus(next === -1 ? search : rows[next]);
  return true;
}

export function useMenuKeys(owner: Owner, onKey: (key: string) => boolean): void {
  const handle = useStable(onKey);
  const touch = useIsTouch();
  useEffect(() => {
    const panel = owner.current;
    if (touch || !(panel instanceof HTMLElement)) return undefined;
    const held = new Set<string>();
    const listen = (event: KeyboardEvent): void => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !panel.contains(target)) return;
      const key = menuKey(event, panel);
      if (key === null || (target.matches(SEARCH) && (key === 'ArrowRight' || key === 'ArrowLeft'))) return;
      if (key === TOGGLE) target.click();
      else if (!navigate(panel, target, key) && !handle(key)) return;
      held.add(event.key);
      event.preventDefault();
      event.stopPropagation();
    };
    const release = (event: KeyboardEvent): void => {
      if (held.delete(event.key)) event.stopPropagation();
    };
    window.addEventListener('keydown', listen, true);
    window.addEventListener('keyup', release, true);
    return () => {
      window.removeEventListener('keydown', listen, true);
      window.removeEventListener('keyup', release, true);
    };
  }, [owner, handle, touch]);
}
