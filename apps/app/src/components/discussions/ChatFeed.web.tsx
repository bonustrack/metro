import { type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FeedColumn } from './FeedColumn.js';
import { earlierFirst, newestFirst, shownFrom } from '../../lib/chat-feed-window.js';

const NEAR_TOP = 800;

interface Held {
  height: number;
  top: number;
}

export function ChatFeed({ rows }: { rows: readonly ReactElement[] }): ReactNode {
  const [first, setFirst] = useState<string | null>(() => newestFirst(rows));
  const from = shownFrom(rows, first);
  const held = useRef<Held | null>(null);
  const latest = useRef({ rows, from });
  latest.current = { rows, from };
  const showEarlier = useCallback(() => {
    const now = latest.current;
    if (now.from === 0 || held.current !== null || window.scrollY > NEAR_TOP) return;
    held.current = { height: document.documentElement.scrollHeight, top: window.scrollY };
    setFirst(earlierFirst(now.rows, now.from));
  }, []);
  useLayoutEffect(() => {
    const was = held.current;
    if (was === null) return;
    held.current = null;
    window.scrollTo({ top: was.top + document.documentElement.scrollHeight - was.height });
  }, [from]);
  useEffect(() => {
    const frame = requestAnimationFrame(showEarlier);
    window.addEventListener('scroll', showEarlier, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', showEarlier);
    };
  }, [showEarlier, from]);
  return <FeedColumn>{rows.slice(from)}</FeedColumn>;
}
