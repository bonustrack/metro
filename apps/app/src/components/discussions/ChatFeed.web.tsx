import { type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FeedColumn } from './FeedColumn.js';
import { earlierFirst, firstFor, newestFirst, shownFrom } from '../../lib/chat-feed-window.js';
import { rowId, type FeedPlace } from '../../lib/chat-place.js';

const NEAR_TOP = 800;

const styles = StyleSheet.create({ row: { display: 'contents' } });

interface Held {
  height: number;
  top: number;
}

export function ChatFeed({ rows, place }: { rows: readonly ReactElement[]; place: FeedPlace }): ReactNode {
  const reach = place.reach.row?.key ?? null;
  const [first, setFirst] = useState<string | null>(() => firstFor(rows, newestFirst(rows), reach));
  const wanted = firstFor(rows, first, reach);
  if (wanted !== first) setFirst(wanted);
  const from = shownFrom(rows, wanted);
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
  return (
    <FeedColumn>
      {rows.slice(from).map((row) => (
        <View key={row.key} nativeID={rowId(row.key ?? '')} style={styles.row}>
          {row}
        </View>
      ))}
    </FeedColumn>
  );
}
