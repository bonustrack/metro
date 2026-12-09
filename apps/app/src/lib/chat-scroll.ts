import { useEffect, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';

const NEAR_BOTTOM = 200;
const AWAY = 400;

const listeners = new Set<() => void>();
let scroller: ScrollView | null = null;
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

const readAway = (): boolean => fromBottom > AWAY;

export function holdChatScroller(view: ScrollView | null): void {
  scroller = view;
  fromBottom = 0;
  stuck = true;
  notify();
}

export function noteChatScroll(event: NativeSyntheticEvent<NativeScrollEvent>): void {
  const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
  fromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
  stuck = fromBottom <= NEAR_BOTTOM;
  notify();
}

export function followChatEnd(): void {
  if (stuck) scroller?.scrollToEnd({ animated: false });
}

export const useAwayFromBottom = (): boolean => useSyncExternalStore(subscribe, readAway, readAway);

export function scrollChatToBottom(): void {
  stuck = true;
  scroller?.scrollToEnd({ animated: false });
}

export function useStickToBottom(change: unknown): void {
  useEffect(() => {
    followChatEnd();
  }, [change]);
}
