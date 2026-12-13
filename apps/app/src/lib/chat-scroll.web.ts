import { useEffect, useRef, useSyncExternalStore } from 'react';

const NEAR_BOTTOM = 200;
const AWAY = 400;

const fromBottom = (): number => document.documentElement.scrollHeight - (window.innerHeight + window.scrollY);

const nearBottom = (): boolean => fromBottom() <= NEAR_BOTTOM;

const readAway = (): boolean => fromBottom() > AWAY;

const subscribe = (listener: () => void): (() => void) => {
  window.addEventListener('scroll', listener, { passive: true });
  window.addEventListener('resize', listener);
  return () => {
    window.removeEventListener('scroll', listener);
    window.removeEventListener('resize', listener);
  };
};

export const useAwayFromBottom = (): boolean => useSyncExternalStore(subscribe, readAway, () => false);

export function scrollChatToBottom(): void {
  window.scrollTo({ top: document.documentElement.scrollHeight });
}

export function useStickToBottom(change: unknown): void {
  const first = useRef(true);
  const stick = useRef(true);
  useEffect(() => {
    const note = (): void => {
      stick.current = nearBottom();
    };
    const grown = new ResizeObserver(() => {
      if (stick.current) window.scrollTo({ top: document.documentElement.scrollHeight });
    });
    window.addEventListener('scroll', note, { passive: true });
    grown.observe(document.body);
    return () => {
      window.removeEventListener('scroll', note);
      grown.disconnect();
    };
  }, []);
  useEffect(() => {
    if (!stick.current && !first.current) return;
    first.current = false;
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [change]);
}
