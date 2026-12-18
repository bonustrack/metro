import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { List } from '@stage-labs/kit/react-native/list';
import { useChatScroller } from '../../lib/chat-scroll.js';

const styles = StyleSheet.create({ fill: { flex: 1 } });

const SCROLL_EVENTS_MS = 64;

export function ChatScroll({ follow, children }: { follow: boolean; children: ReactNode }): ReactNode {
  const scroller = useChatScroller();
  if (!follow)
    return (
      <List style={styles.fill} keyboardShouldPersistTaps="handled">
        {children}
      </List>
    );
  return (
    <List ref={scroller.holdScroller} style={styles.fill} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onScroll={scroller.noteScroll} onScrollEndDrag={scroller.noteScroll} onMomentumScrollEnd={scroller.noteScroll} scrollEventThrottle={SCROLL_EVENTS_MS}
      onContentSizeChange={scroller.followEnd} onLayout={scroller.followEnd}>
      {children}
    </List>
  );
}
