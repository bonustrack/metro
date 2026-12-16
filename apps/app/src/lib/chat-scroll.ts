import { useEffect, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import type { FeedPlace } from './chat-place.js';

const NEAR_BOTTOM = 200;
const AWAY = 400;
const HOLD = { minIndexForVisible: 0 } as const;

const listeners = new Set<() => void>();
let toEnd: (() => void) | null = null;
let fromBottom = 0;
let stuck = true;

const notify = (): void => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const awayFromBottom = (): boolean => fromBottom > AWAY;

const readHold = (): typeof HOLD | undefined => (stuck ? undefined : HOLD);

function hold(end: (() => void) | null): void {
  toEnd = end;
  fromBottom = 0;
  stuck = true;
  notify();
}

function note(distance: number): void {
  fromBottom = distance;
  stuck = fromBottom <= NEAR_BOTTOM;
  notify();
}

export function holdChatScroller(view: ScrollView | null): void {
  hold(view === null ? null : () => { view.scrollToEnd({ animated: false }); });
}

interface Feed {
  scrollToOffset: (to: { offset: number; animated: boolean }) => void;
}

export function holdChatFeed(list: Feed | null): void {
  hold(list === null ? null : () => { list.scrollToOffset({ offset: 0, animated: false }); });
}

export function noteChatScroll(event: NativeSyntheticEvent<NativeScrollEvent>): void {
  const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
  note(contentSize.height - (contentOffset.y + layoutMeasurement.height));
}

export function noteFeedScroll(event: NativeSyntheticEvent<NativeScrollEvent>): void {
  note(event.nativeEvent.contentOffset.y);
}

export function leaveChatEnd(): void {
  note(AWAY + 1);
}

export function followChatEnd(): void {
  if (stuck) toEnd?.();
}

export const useAwayFromBottom = (): boolean => useSyncExternalStore(subscribe, awayFromBottom, awayFromBottom);

export const useFeedHold = (): typeof HOLD | undefined => useSyncExternalStore(subscribe, readHold, readHold);

export function scrollChatToBottom(): void {
  toEnd?.();
  note(0);
}

export const useStickToBottom: (view: string, change: unknown, feed?: FeedPlace | null) => void = (view, change) => {
  useEffect(() => {
    followChatEnd();
  }, [view, change]);
};
