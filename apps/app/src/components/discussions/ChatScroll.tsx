import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { List } from '@stage-labs/kit/react-native/list';
import { followChatEnd, holdChatScroller, noteChatScroll } from '../../lib/chat-scroll.js';

const styles = StyleSheet.create({ fill: { flex: 1 } });

const SCROLL_EVENTS_MS = 64;

export function ChatScroll({ follow, children }: { follow: boolean; children: ReactNode }): ReactNode {
  if (!follow)
    return (
      <List style={styles.fill} keyboardShouldPersistTaps="handled">
        {children}
      </List>
    );
  return (
    <List ref={holdChatScroller} style={styles.fill} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onScroll={noteChatScroll} onScrollEndDrag={noteChatScroll} onMomentumScrollEnd={noteChatScroll} scrollEventThrottle={SCROLL_EVENTS_MS}
      onContentSizeChange={followChatEnd} onLayout={followChatEnd}>
      {children}
    </List>
  );
}
