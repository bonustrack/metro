import { PHONE_TAB_ORDER, type PhoneTab } from './shell-sections.js';
import { swipeLeaves } from './swipe-back.js';

export const SWIPE_EDGE = 24;
const HELD_MS = 400;
const END_PULL = 0.25;

export function tabToward(tab: PhoneTab, moved: number): PhoneTab | null {
  if (moved === 0) return null;
  return PHONE_TAB_ORDER[PHONE_TAB_ORDER.indexOf(tab) + (moved < 0 ? 1 : -1)] ?? null;
}

export const swipeFollows = (heldFor: number, typing: boolean): boolean => heldFor < HELD_MS && !typing;

export function pageShift(tab: PhoneTab, moved: number): number {
  if (tabToward(tab, moved) !== null) return moved;
  return moved < 0 ? moved * END_PULL : 0;
}

export function swipedTab(tab: PhoneTab, moved: number, speed: number, width: number): PhoneTab | null {
  const way = moved < 0 ? -1 : 1;
  return swipeLeaves(moved * way, speed * way, width) ? tabToward(tab, moved) : null;
}
