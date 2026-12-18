import { createContext, type ReactElement, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { FEED_GUTTER, FEED_MAX, FEED_TOP, LAST_MESSAGE_ROOM, MESSAGE_GAP } from './FeedColumn.js';
import { FeedPlacer } from '../../lib/chat-feed-placer.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { useChatScroller, useFeedHold } from '../../lib/chat-scroll.js';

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

const PlacerContext = createContext<FeedPlacer | null>(null);

interface CellProps {
  cellKey: string;
  children: ReactNode;
  style: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
}

function Cell({ cellKey, children, style, onLayout }: CellProps): ReactNode {
  const placer = useContext(PlacerContext);
  const laidOut = useCallback((event: LayoutChangeEvent) => {
    placer?.frame(cellKey, event.nativeEvent.layout);
    onLayout?.(event);
  }, [placer, cellKey, onLayout]);
  useEffect(() => () => { placer?.frame(cellKey, null); }, [placer, cellKey]);
  return (
    <View style={style} onLayout={laidOut}>
      {children}
    </View>
  );
}

type Scrolled = NativeSyntheticEvent<NativeScrollEvent>;

function useFeedPlacer(rows: readonly ReactElement[], place: FeedPlace): FeedPlacer {
  const [placer] = useState(() => new FeedPlacer());
  const scroller = useChatScroller();
  placer.keys = useMemo(() => rows.map(keyOf), [rows]);
  placer.place = place;
  const { turn } = place.reach;
  useEffect(() => {
    const { row } = placer.place?.reach ?? { row: null };
    if (row !== null) scroller.leaveEnd();
    else if (turn > 0) scroller.toBottom();
    placer.reach(row);
    return () => { placer.stop(); };
  }, [placer, scroller, turn]);
  return placer;
}

export function ChatFeed({ rows, place }: { rows: readonly ReactElement[]; place: FeedPlace }): ReactNode {
  const newestFirst = useMemo(() => [...rows].reverse(), [rows]);
  const positionHold = useFeedHold();
  const scroller = useChatScroller();
  const placer = useFeedPlacer(newestFirst, place);
  const hold = useCallback((list: FlatList<ReactElement> | null) => {
    scroller.holdFeed(list);
    placer.list = list;
  }, [placer, scroller]);
  const sized = useCallback((event: LayoutChangeEvent) => { placer.sized(event.nativeEvent.layout.height); }, [placer]);
  const dragged = useCallback(() => { placer.stop(); }, [placer]);
  const rested = useCallback((event: Scrolled) => {
    scroller.noteFeed(event);
    placer.rested(event.nativeEvent.contentOffset.y);
  }, [placer, scroller]);
  const missed = useCallback((info: { index: number; averageItemLength: number }) => { placer.missed(info); }, [placer]);
  return (
    <PlacerContext.Provider value={placer}>
      <FlatList
        ref={hold}
        data={newestFirst}
        renderItem={drawRow}
        keyExtractor={keyOf}
        inverted
        style={styles.fill}
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={Gap}
        CellRendererComponent={Cell}
        initialNumToRender={FIRST_ROWS}
        maxToRenderPerBatch={BATCH_ROWS}
        windowSize={WINDOW_SCREENS}
        maintainVisibleContentPosition={positionHold}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
        onLayout={sized}
        onScroll={scroller.noteFeed}
        onScrollBeginDrag={dragged}
        onScrollEndDrag={rested}
        onMomentumScrollEnd={rested}
        onScrollToIndexFailed={missed}
        scrollEventThrottle={SCROLL_EVENTS_MS}
      />
    </PlacerContext.Provider>
  );
}
