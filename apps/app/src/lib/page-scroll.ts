import { createStore } from './store.js';

const TOP_SLACK = 48;

const atTop = createStore(() => true);
let toTop: (() => void) | null = null;

export function notePageOffset(offset: number): void {
  atTop.set(offset < TOP_SLACK);
}

export function setPageScroller(scroll: (() => void) | null): void {
  toTop = scroll;
  if (scroll === null) notePageOffset(0);
}

export function scrollPageToTop(): void {
  toTop?.();
}

export const usePageAtTop = atTop.use;
