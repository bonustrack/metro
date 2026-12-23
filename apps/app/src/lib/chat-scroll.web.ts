import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { CHAT_TOP_BAR } from '../components/ui/sizes.js';
import { atChatEnd, lineIn, rowAtLine, rowId, type FeedPlace, type RowPlace } from './chat-place.js';
import { keepScroll, keptScroll } from './chat-scroll-kept.js';

const AWAY = 400;
const RESTORE_MS = 1500;
const REPORT_MS = 200;
const ROWS = `[id^="${rowId('')}"]`;
const INPUTS = ['wheel', 'touchmove', 'keydown'] as const;

const height = (): number => document.documentElement.scrollHeight;

const fromBottom = (): number => height() - (window.innerHeight + window.scrollY);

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

function scrollChatToBottom(): void {
  window.scrollTo({ top: height() });
}

export const useScrollToBottom = (): (() => void) => scrollChatToBottom;

type Target = number | RowPlace;

interface Place {
  stick: boolean;
  top: number;
  target: Target | null;
  until: number;
  report: ReturnType<typeof setTimeout> | undefined;
}

interface Feed {
  current: FeedPlace | null;
}

function restoring(place: Place): Target | null {
  if (place.target !== null && Date.now() > place.until) place.target = null;
  return place.target;
}

function rowTop(row: RowPlace): number | null {
  const box = document.getElementById(rowId(row.key))?.firstElementChild?.getBoundingClientRect();
  return box === undefined ? null : lineIn({ top: box.top + window.scrollY, height: box.height }, row.part) - CHAT_TOP_BAR;
}

function settle(place: Place): void {
  const target = restoring(place);
  const top = target === null || typeof target === 'number' ? target : rowTop(target);
  if (top !== null) window.scrollTo({ top });
}

function rowAtTop(marks: ReadonlyMap<string, string>): RowPlace | null {
  const boxes = [...document.querySelectorAll(ROWS)].flatMap((row) => {
    const box = row.firstElementChild?.getBoundingClientRect();
    return box === undefined ? [] : [{ key: row.id.slice(rowId('').length), top: box.top, height: box.height }];
  });
  return rowAtLine(boxes, CHAT_TOP_BAR, (key) => marks.has(key));
}

function follow(place: Place): void {
  if (!place.stick || restoring(place) !== null) return;
  if (window.scrollY < place.top - 1 && !atChatEnd(fromBottom())) return;
  scrollChatToBottom();
  place.top = window.scrollY;
}

function watch(place: Place, feed: Feed): () => void {
  const report = (): void => {
    if (restoring(place) === null) feed.current?.note(place.stick ? null : rowAtTop(feed.current.marks));
  };
  const note = (): void => {
    if (restoring(place) !== null) return;
    place.stick = atChatEnd(fromBottom());
    place.top = window.scrollY;
    clearTimeout(place.report);
    place.report = setTimeout(report, REPORT_MS);
  };
  const letGo = (): void => {
    place.target = null;
  };
  const grown = new ResizeObserver(() => {
    if (restoring(place) !== null) settle(place);
    else follow(place);
  });
  window.addEventListener('scroll', note, { passive: true });
  for (const input of INPUTS) window.addEventListener(input, letGo, { passive: true });
  grown.observe(document.body);
  return () => {
    clearTimeout(place.report);
    window.removeEventListener('scroll', note);
    for (const input of INPUTS) window.removeEventListener(input, letGo);
    grown.disconnect();
  };
}

export function useStickToBottom(view: string, change: unknown, feed: FeedPlace | null = null): void {
  const place = useRef<Place>({ stick: true, top: 0, target: null, until: 0, report: undefined }).current;
  const latest = useRef(feed);
  latest.current = feed;
  useEffect(() => watch(place, latest), [place]);
  const turn = feed?.reach.turn ?? null;
  useLayoutEffect(() => {
    const synced = latest.current;
    const target = synced === null ? keptScroll(view) : synced.reach.row;
    place.stick = target === null;
    place.top = typeof target === 'number' ? target : 0;
    place.target = target;
    place.until = Date.now() + RESTORE_MS;
    if (target === null) follow(place);
    else settle(place);
    return () => {
      if (synced === null) keepScroll(view, place.stick ? null : place.top);
    };
  }, [view, turn, place]);
  useEffect(() => {
    follow(place);
  }, [change, place]);
}
