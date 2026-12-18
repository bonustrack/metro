import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { StyleSheet, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from 'react-native';
import { List } from '@stage-labs/kit/react-native/list';
import { useIsNarrow } from '../lib/media.js';
import { pageKey } from '../lib/page-key.js';
import { notePageOffset, setPageScroller } from '../lib/page-scroll.js';
import { useSelection } from '../lib/route-hash.js';

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { flexGrow: 1 } });

const SCROLL_EVENTS_MS = 64;

const noteScroll = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
  notePageOffset(event.nativeEvent.contentOffset.y);
};

export function PageScroll({ children }: { children: ReactNode }): ReactNode {
  const ref = useRef<ScrollView>(null);
  const page = pageKey(useSelection(), useIsNarrow());
  useLayoutEffect(() => {
    if (page !== null) ref.current?.scrollTo({ y: 0, animated: false });
  }, [page]);
  useEffect(() => {
    setPageScroller(() => {
      ref.current?.scrollTo({ y: 0, animated: true });
    });
    return () => {
      setPageScroller(null);
    };
  }, []);
  return (
    <List ref={ref} style={styles.fill} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" onScroll={noteScroll} scrollEventThrottle={SCROLL_EVENTS_MS}>
      {children}
    </List>
  );
}
