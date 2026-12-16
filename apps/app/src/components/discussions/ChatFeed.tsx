import { type ReactElement, type ReactNode, useMemo } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { FEED_GUTTER, FEED_MAX, FEED_TOP, LAST_MESSAGE_ROOM, MESSAGE_GAP } from './FeedColumn.js';
import { holdChatFeed, noteFeedScroll, useFeedHold } from '../../lib/chat-scroll.js';

const SCROLL_EVENTS_MS = 64;
const FIRST_ROWS = 6;
const BATCH_ROWS = 6;
const WINDOW_SCREENS = 9;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'flex-end', width: '100%', maxWidth: FEED_MAX, alignSelf: 'center', paddingHorizontal: FEED_GUTTER, paddingTop: LAST_MESSAGE_ROOM, paddingBottom: FEED_TOP },
  gap: { height: MESSAGE_GAP },
});

const keyOf = (row: ReactElement, index: number): string => row.key ?? String(index);

const drawRow = ({ item }: { item: ReactElement }): ReactElement => item;

function Gap(): ReactNode {
  return <View style={styles.gap} />;
}

export function ChatFeed({ rows }: { chat: string; rows: readonly ReactElement[] }): ReactNode {
  const newestFirst = useMemo(() => [...rows].reverse(), [rows]);
  const positionHold = useFeedHold();
  return (
    <FlatList
      ref={holdChatFeed}
      data={newestFirst}
      renderItem={drawRow}
      keyExtractor={keyOf}
      inverted
      style={styles.fill}
      contentContainerStyle={styles.content}
      ItemSeparatorComponent={Gap}
      initialNumToRender={FIRST_ROWS}
      maxToRenderPerBatch={BATCH_ROWS}
      windowSize={WINDOW_SCREENS}
      maintainVisibleContentPosition={positionHold}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
      onScroll={noteFeedScroll}
      onScrollEndDrag={noteFeedScroll}
      onMomentumScrollEnd={noteFeedScroll}
      scrollEventThrottle={SCROLL_EVENTS_MS}
    />
  );
}
