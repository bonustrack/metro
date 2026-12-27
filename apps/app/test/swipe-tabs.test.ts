import { describe, expect, test } from 'bun:test';
import { PHONE_TAB_ORDER, PHONE_TAB_TARGETS, phoneTabOf } from '../src/lib/shell-sections.ts';
import { pageShift, swipedTab, swipeFollows, tabToward } from '../src/lib/swipe-tabs.ts';

describe('the swipe between the footer tabs', () => {
  test('goes in the order of the footer, each tab at its own address', () => {
    expect(PHONE_TAB_ORDER).toEqual(['chats', 'agents', 'settings', 'account']);
    expect(PHONE_TAB_ORDER.map((tab) => phoneTabOf(PHONE_TAB_TARGETS[tab]))).toEqual([...PHONE_TAB_ORDER]);
  });

  test('left is the next tab, right the one before, and the ends do not wrap', () => {
    expect(PHONE_TAB_ORDER.map((tab) => tabToward(tab, -1))).toEqual(['agents', 'settings', 'account', null]);
    expect(PHONE_TAB_ORDER.map((tab) => tabToward(tab, 1))).toEqual([null, 'chats', 'agents', 'settings']);
    expect(tabToward('agents', 0)).toBeNull();
  });

  test('switches after a fifth of the width or a quick flick, both ways', () => {
    expect(swipedTab('agents', -79, 0, 390)).toBe('settings');
    expect(swipedTab('agents', 79, 0, 390)).toBe('chats');
    expect(swipedTab('agents', -78, 0, 390)).toBeNull();
    expect(swipedTab('agents', -30, -451, 390)).toBe('settings');
    expect(swipedTab('agents', 30, 451, 390)).toBe('chats');
    expect(swipedTab('agents', -30, -450, 390)).toBeNull();
  });

  test('stays for a short move, a flick the other way and past an end', () => {
    expect(swipedTab('agents', -10, -2000, 390)).toBeNull();
    expect(swipedTab('agents', -30, 900, 390)).toBeNull();
    expect(swipedTab('chats', 300, 900, 390)).toBeNull();
    expect(swipedTab('account', -300, -900, 390)).toBeNull();
  });

  test('the page follows the finger, gives a little past Account and not at all before Chats', () => {
    expect(pageShift('agents', -120)).toBe(-120);
    expect(pageShift('agents', 120)).toBe(120);
    expect(pageShift('account', -120)).toBe(-30);
    expect(pageShift('chats', 120)).toBe(0);
  });

  test('a long press and a text field in use keep the finger to themselves', () => {
    expect(swipeFollows(399, false)).toBe(true);
    expect(swipeFollows(400, false)).toBe(false);
    expect(swipeFollows(50, true)).toBe(false);
  });
});
