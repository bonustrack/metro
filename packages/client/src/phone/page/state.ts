import { nameOf, roleOf } from './dom.js';

export interface PageState {
  doc: string;
  refs: WeakMap<Element, string>;
  byRef: Map<string, WeakRef<Element>>;
  next: number;
  seen: WeakMap<Element, string[]>;
  root: Element | null;
  focused: Element | null;
  path: string;
  actedAt: number;
  changedAt: number;
  busy: number;
  trusted: number;
  pressed: number;
  lifted: number;
  leaving: number;
  scrolled: WeakMap<Node, number>;
  scrolledAt: number;
  lookedAt: number;
  shown: string;
  watch: (root: Node) => void;
}

export class PageError extends Error {}

export function newState(note: (kind: string, text: string) => void): PageState {
  const observer = new MutationObserver(() => { state.changedAt = performance.now(); });
  const watched = new WeakSet<Node>();
  const state: PageState = {
    doc: Math.random().toString(36).slice(2, 12), refs: new WeakMap(), byRef: new Map(), next: 1, seen: new WeakMap(), root: null, focused: null, path: '',
    actedAt: 0, changedAt: 0, busy: 0, trusted: 0, pressed: 0, lifted: 0, leaving: 0, scrolled: new WeakMap(), scrolledAt: 0, lookedAt: 0, shown: '',
    watch: (root) => {
      if (watched.has(root)) return;
      watched.add(root);
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributeFilter: ['class', 'hidden', 'disabled', 'open', 'value', 'aria-expanded', 'aria-checked', 'aria-selected', 'aria-hidden', 'aria-busy', 'aria-invalid'] });
      root.addEventListener('scroll', (event) => { state.scrolledAt = performance.now(); if (event.target instanceof Node) state.scrolled.set(event.target, state.scrolledAt); }, { capture: true, passive: true });
    },
  };
  state.watch(document);
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click'] as const) window.addEventListener(type, ({ isTrusted }) => {
    if (!isTrusted) return;
    const now = performance.now();
    if (type === 'pointerdown') Object.assign(state, { trusted: now, pressed: now, lifted: 0 });
    else if (type === 'pointerup') state.lifted = now;
    else Object.assign(state, { trusted: type === 'click' ? now : state.trusted, pressed: 0 });
  }, true);
  window.addEventListener('beforeunload', () => { state.leaving = performance.now(); });
  window.addEventListener('pageshow', ({ persisted }) => { if (persisted) Object.assign(state, { leaving: 0, path: '' }); });
  for (const kind of ['alert', 'confirm', 'prompt'] as const) {
    const native: unknown = Reflect.get(window, kind);
    if (typeof native !== 'function') continue;
    Reflect.set(window, kind, (...args: unknown[]): unknown => {
      note(kind, typeof args[0] === 'string' ? args[0].slice(0, 300) : '');
      const answer: unknown = Reflect.apply(native, window, args);
      note('closed', '');
      return answer;
    });
  }
  return state;
}

export function refOf(state: PageState, el: Element): string {
  const known = state.refs.get(el);
  if (known !== undefined) return known;
  const ref = `e${String(state.next)}`;
  state.next += 1;
  state.refs.set(el, ref);
  state.byRef.set(ref, new WeakRef(el));
  return ref;
}

export function elementOf(state: PageState, ref: string): Element {
  const el = state.byRef.get(ref)?.deref();
  if (el?.isConnected === true) return el;
  throw new PageError(`${ref} is not on this page (it changed, or the ref is from another tab). Take a snapshot and use a ref from it.`);
}

export const named = (state: PageState, el: Element): string => `${refOf(state, el)} ${roleOf(el) || 'element'} "${nameOf(el, 60)}"`;
