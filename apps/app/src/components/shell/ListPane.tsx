import { type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { List } from '@stage-labs/kit/react-native/list';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, PANE_GUTTER } from '../ui/sizes.js';
import { useSwipesTabs } from '../../lib/media.js';
import { SHRINK, SWIPED, webOnly } from '../../lib/style.js';

const HEAD_GAP = 20;

const styles = StyleSheet.create({ scroll: { flex: 1 }, content: { paddingBottom: 24 } });

const SELF_SCROLL = StyleSheet.flatten([styles.scroll, styles.content, webOnly({ overflowY: 'auto', minHeight: 0 })]);

const SWIPED_SCROLL = StyleSheet.flatten([SELF_SCROLL, SWIPED]);

export function PaneScroll({ top = HEAD_GAP, children }: { top?: number; children: ReactNode }): ReactNode {
  const swipes = useSwipesTabs();
  const room = { paddingTop: top };
  if (Platform.OS === 'web') return <View style={[swipes ? SWIPED_SCROLL : SELF_SCROLL, room]}>{children}</View>;
  return (
    <List style={styles.scroll} contentContainerStyle={StyleSheet.flatten([styles.content, room])} keyboardShouldPersistTaps="handled">
      {children}
    </List>
  );
}

export function ListPane({ title, children }: { title: string; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column weight={1} minHeight={0}>
      <Row height={CHAT_TOP_BAR} align="center" padding={{ x: PANE_GUTTER }} border={{ bottom: side(palette.border) }}>
        <Text accessibilityRole="header" size="xl" fontWeight="semibold" numberOfLines={1} style={SHRINK}>
          {title}
        </Text>
      </Row>
      <PaneScroll>{children}</PaneScroll>
    </Column>
  );
}
