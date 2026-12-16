import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { keepScroll, keptScroll } from './chat-scroll-kept.js';

const NEAR_BOTTOM = 200;
const AWAY = 400;
const RESTORE_MS = 1500;
const INPUTS = ['wheel', 'touchmove', 'keydown'] as const;

const height = (): number => document.documentElement.scrollHeight;

const fromBottom = (): number => height() - (window.innerHeight + window.scrollY);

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
  window.scrollTo({ top: height() });
}

interface Place {
  stick: boolean;
  top: number;
  target: number | null;
  until: number;
}

function restoring(place: Place): number | null {
  if (place.target !== null && Date.now() > place.until) place.target = null;
  return place.target;
}

function settle(place: Place): void {
  const target = restoring(place);
  if (target !== null) window.scrollTo({ top: target });
}

function watch(place: Place): () => void {
  const note = (): void => {
    if (restoring(place) !== null) return;
    place.stick = nearBottom();
    place.top = window.scrollY;
  };
  const letGo = (): void => {
    place.target = null;
  };
  const grown = new ResizeObserver(() => {
    if (restoring(place) !== null) settle(place);
    else if (place.stick) scrollChatToBottom();
  });
  window.addEventListener('scroll', note, { passive: true });
  for (const input of INPUTS) window.addEventListener(input, letGo, { passive: true });
  grown.observe(document.body);
  return () => {
    window.removeEventListener('scroll', note);
    for (const input of INPUTS) window.removeEventListener(input, letGo);
    grown.disconnect();
  };
}

export function useStickToBottom(view: string, change: unknown): void {
  const place = useRef<Place>({ stick: true, top: 0, target: null, until: 0 }).current;
  useEffect(() => watch(place), [place]);
  useLayoutEffect(() => {
    const saved = keptScroll(view);
    place.stick = saved === null;
    place.top = saved ?? 0;
    place.target = saved;
    place.until = Date.now() + RESTORE_MS;
    if (saved === null) scrollChatToBottom();
    else settle(place);
    return () => {
      keepScroll(view, place.stick ? null : place.top);
    };
  }, [view, place]);
  useEffect(() => {
    if (place.stick && restoring(place) === null) scrollChatToBottom();
  }, [change, place]);
}
