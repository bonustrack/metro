import { describe, expect, test } from 'bun:test';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { chatScroller } from '../src/lib/chat-scroll.ts';

const scrolledTo = (y: number): NativeSyntheticEvent<NativeScrollEvent> => ({ nativeEvent: { contentOffset: { x: 0, y } } }) as NativeSyntheticEvent<NativeScrollEvent>;

describe('the scroll to latest arrow on the phone', () => {
  test('a small scroll pauses streaming until the reader returns to the end', () => {
    const scroller = chatScroller();
    let jumps = 0;
    scroller.holdFeed({ scrollToOffset: () => { jumps++; } });
    scroller.noteFeed(scrolledTo(8));
    for (let update = 0; update < 20; update++) scroller.followEnd();
    expect(jumps).toBe(0);
    scroller.noteFeed(scrolledTo(0.5));
    scroller.followEnd();
    expect(jumps).toBe(1);
  });

  test('it shows only far from the newest message', () => {
    const scroller = chatScroller();
    scroller.holdFeed({ scrollToOffset: () => undefined });
    expect(scroller.away()).toBe(false);
    scroller.noteFeed(scrolledTo(300));
    expect(scroller.away()).toBe(false);
    scroller.noteFeed(scrolledTo(900));
    expect(scroller.away()).toBe(true);
  });

  test('a tap scrolls to the end and hides it at once, with no scroll event from the list', () => {
    const jumps: number[] = [];
    const scroller = chatScroller();
    scroller.holdFeed({ scrollToOffset: ({ offset }) => { jumps.push(offset); } });
    scroller.noteFeed(scrolledTo(2000));
    expect(scroller.away()).toBe(true);
    scroller.toBottom();
    expect(jumps).toEqual([0]);
    expect(scroller.away()).toBe(false);
  });
});

describe('a worker page stacked over its chat on the phone', () => {
  test('each page keeps its own list and its own distance from the end', () => {
    const jumps: string[] = [];
    const chat = chatScroller();
    const worker = chatScroller();
    chat.holdFeed({ scrollToOffset: () => { jumps.push('chat'); } });
    worker.holdFeed({ scrollToOffset: () => { jumps.push('worker'); } });
    chat.noteFeed(scrolledTo(2000));
    expect(chat.away()).toBe(true);
    expect(worker.away()).toBe(false);
    worker.followEnd();
    chat.followEnd();
    expect(jumps).toEqual(['worker']);
  });

  test('a page that leaves does not take the list of the page under it', () => {
    const jumps: string[] = [];
    const chat = chatScroller();
    const worker = chatScroller();
    chat.holdFeed({ scrollToOffset: () => { jumps.push('chat'); } });
    worker.holdFeed({ scrollToOffset: () => { jumps.push('worker'); } });
    worker.holdFeed(null);
    chat.toBottom();
    worker.toBottom();
    expect(jumps).toEqual(['chat']);
  });

  test('a listener hears only its own page', () => {
    const heard: string[] = [];
    const chat = chatScroller();
    const worker = chatScroller();
    chat.subscribe(() => { heard.push('chat'); });
    const stop = worker.subscribe(() => { heard.push('worker'); });
    worker.noteFeed(scrolledTo(900));
    stop();
    worker.noteFeed(scrolledTo(0));
    expect(heard).toEqual(['worker']);
  });
});
