import { describe, expect, test } from 'bun:test';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { awayFromBottom, holdChatFeed, noteFeedScroll, scrollChatToBottom } from '../src/lib/chat-scroll.ts';

const scrolledTo = (y: number): NativeSyntheticEvent<NativeScrollEvent> => ({ nativeEvent: { contentOffset: { x: 0, y } } }) as NativeSyntheticEvent<NativeScrollEvent>;

describe('the scroll to latest arrow on the phone', () => {
  test('it shows only far from the newest message', () => {
    holdChatFeed({ scrollToOffset: () => undefined });
    expect(awayFromBottom()).toBe(false);
    noteFeedScroll(scrolledTo(300));
    expect(awayFromBottom()).toBe(false);
    noteFeedScroll(scrolledTo(900));
    expect(awayFromBottom()).toBe(true);
  });

  test('a tap scrolls to the end and hides it at once, with no scroll event from the list', () => {
    const jumps: number[] = [];
    holdChatFeed({ scrollToOffset: ({ offset }) => { jumps.push(offset); } });
    noteFeedScroll(scrolledTo(2000));
    expect(awayFromBottom()).toBe(true);
    scrollChatToBottom();
    expect(jumps).toEqual([0]);
    expect(awayFromBottom()).toBe(false);
  });
});
