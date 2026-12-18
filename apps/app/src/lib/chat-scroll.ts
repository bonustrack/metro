import { createContext, createElement, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import type { FeedPlace } from './chat-place.js';

const NEAR_BOTTOM = 200;
const AWAY = 400;
const HOLD = { minIndexForVisible: 0 } as const;

type Scrolled = NativeSyntheticEvent<NativeScrollEvent>;

interface Feed {
  scrollToOffset: (to: { offset: number; animated: boolean }) => void;
}

export interface ChatScroller {
  holdScroller: (view: ScrollView | null) => void;
  holdFeed: (list: Feed | null) => void;
  noteScroll: (event: Scrolled) => void;
  noteFeed: (event: Scrolled) => void;
  leaveEnd: () => void;
  followEnd: () => void;
  toBottom: () => void;
  away: () => boolean;
  feedHold: () => typeof HOLD | undefined;
  subscribe: (listener: () => void) => () => void;
}

export function chatScroller(): ChatScroller {
  const listeners = new Set<() => void>();
  let toEnd: (() => void) | null = null;
  let fromBottom = 0;
  let stuck = true;
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const hold = (end: (() => void) | null): void => {
    toEnd = end;
    fromBottom = 0;
    stuck = true;
    notify();
  };
  const note = (distance: number): void => {
    fromBottom = distance;
    stuck = fromBottom <= NEAR_BOTTOM;
    notify();
  };
  return {
    holdScroller: (view) => { hold(view === null ? null : () => { view.scrollToEnd({ animated: false }); }); },
    holdFeed: (list) => { hold(list === null ? null : () => { list.scrollToOffset({ offset: 0, animated: false }); }); },
    noteScroll: (event) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      note(contentSize.height - (contentOffset.y + layoutMeasurement.height));
    },
    noteFeed: (event) => { note(event.nativeEvent.contentOffset.y); },
    leaveEnd: () => { note(AWAY + 1); },
    followEnd: () => {
      if (stuck) toEnd?.();
    },
    toBottom: () => {
      toEnd?.();
      note(0);
    },
    away: () => fromBottom > AWAY,
    feedHold: () => (stuck ? undefined : HOLD),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ScrollerContext = createContext<ChatScroller>(chatScroller());

export const useChatScroller = (): ChatScroller => useContext(ScrollerContext);

export function ChatScrollScope({ children }: { children: ReactNode }): ReactNode {
  const [own] = useState(chatScroller);
  return createElement(ScrollerContext.Provider, { value: own }, children);
}

export function useAwayFromBottom(): boolean {
  const scroller = useChatScroller();
  return useSyncExternalStore(scroller.subscribe, scroller.away, scroller.away);
}

export function useFeedHold(): typeof HOLD | undefined {
  const scroller = useChatScroller();
  return useSyncExternalStore(scroller.subscribe, scroller.feedHold, scroller.feedHold);
}

export const useScrollToBottom = (): (() => void) => useChatScroller().toBottom;

export const useStickToBottom: (view: string, change: unknown, feed?: FeedPlace | null) => void = (view, change) => {
  const scroller = useChatScroller();
  useEffect(() => {
    scroller.followEnd();
  }, [scroller, view, change]);
};
