import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { isRecord } from '@metro-labs/client/read';
import { plainKey } from './list-keys.js';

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

export function useMenuKeys(onKey: (key: string) => boolean, own: Owner | null = null): void {
  const latest = useRef(onKey);
  useEffect(() => {
    latest.current = onKey;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const held = new Set<string>();
    const listen = (event: KeyboardEvent): void => {
      const key = menuKey(event, own?.current ?? null);
      if (key === null || !latest.current(key)) return;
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
  }, [own]);
}
