import { type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';

const CHEVRON = 14;

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: PANE_GUTTER, paddingTop: 4, paddingBottom: 8 },
  pressed: { opacity: 0.7 },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
  hidden: { opacity: 0 },
});

interface SectionHeadProps {
  label: string;
  pinned: boolean;
  collapsed: boolean;
  count: number;
  unread: number;
  sectionHovered: boolean;
  onToggle: () => void;
}

const arrowShown = (collapsed: boolean, sectionHovered: boolean, hovered: boolean): boolean => Platform.OS !== 'web' || collapsed || sectionHovered || hovered;

function Chevron({ collapsed, shown, color }: { collapsed: boolean; shown: boolean; color: string }): ReactNode {
  return (
    <View style={shown ? undefined : styles.hidden}>
      <Icon name={collapsed ? 'chevronRight' : 'chevronBottom'} size={CHEVRON} color={color} />
    </View>
  );
}

export function SectionHead({ label, pinned, collapsed, count, unread, sectionHovered, onToggle }: SectionHeadProps): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const color = hovered ? palette.link : palette.sub;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} accessibilityLabel={`${label}, ${String(count)} ${count === 1 ? 'chat' : 'chats'}`} onPress={onToggle}
      onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut} style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}>
      {pinned ? <Icon name="thumbtack" size={ICON_SIZE.sm} color={color} /> : null}
      <Text size="2xs" color={hovered ? 'link' : 'secondary'} style={styles.caps}>{label}</Text>
      <Chevron collapsed={collapsed} shown={arrowShown(collapsed, sectionHovered, hovered)} color={color} />
      <Column weight={1} />
      {collapsed && unread > 0 ? <CountPill count={unread} /> : null}
    </Pressable>
  );
}
