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
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
}

export function useStickToBottom(change: unknown): void {
  const first = useRef(true);
  const stick = useRef(true);
  useEffect(() => {
    const note = (): void => {
      stick.current = nearBottom();
    };
    window.addEventListener('scroll', note, { passive: true });
    return () => {
      window.removeEventListener('scroll', note);
    };
  }, []);
  useEffect(() => {
    if (!stick.current && !first.current) return;
    first.current = false;
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [change]);
}
