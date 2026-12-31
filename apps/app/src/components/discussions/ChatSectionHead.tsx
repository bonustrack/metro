import { type ReactElement, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot } from './ActivityDot.js';

const CHEVRON = 14;
export const HEAD_TOP = 10;
export const HEAD_BOTTOM = 10;
const TITLE_LINE = 17;
const HEAD_HEIGHT = HEAD_TOP + TITLE_LINE + HEAD_BOTTOM;

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'stretch', height: HEAD_HEIGHT },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, flexGrow: 1, flexShrink: 1, minWidth: 0, paddingHorizontal: PANE_GUTTER, paddingTop: HEAD_TOP, paddingBottom: HEAD_BOTTOM },
  pressed: { opacity: 0.7 },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
  hidden: { opacity: 0 },
});

interface SectionHeadProps {
  label: string;
  pinned: boolean;
  collapsed: boolean;
  count: number;
  unread: boolean;
  working: boolean;
  sectionHovered: boolean;
  onToggle: () => void;
  wrapToggle?: (node: ReactElement) => ReactNode;
}

const asIs = (node: ReactElement): ReactNode => node;

export const arrowShown = (collapsed: boolean, sectionHovered: boolean, hovered: boolean): boolean => Platform.OS !== 'web' || collapsed || sectionHovered || hovered;

export function SectionChevron({ collapsed, shown, color }: { collapsed: boolean; shown: boolean; color: string }): ReactNode {
  return (
    <View style={shown ? undefined : styles.hidden}>
      <Icon name={collapsed ? 'chevronRight' : 'chevronBottom'} size={CHEVRON} color={color} />
    </View>
  );
}

export function SectionHead({ label, pinned, collapsed, count, unread, working, sectionHovered, onToggle, wrapToggle = asIs }: SectionHeadProps): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const color = hovered ? palette.link : palette.sub;
  return (
    <View style={styles.bar}>
      {wrapToggle(
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} accessibilityLabel={`${label}, ${String(count)} ${count === 1 ? 'chat' : 'chats'}`} onPress={onToggle}
          onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut} style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}>
          {pinned ? <Icon name="thumbtack" size={ICON_SIZE.sm} color={color} /> : null}
          <Text size="2xs" color={hovered ? 'link' : 'secondary'} numberOfLines={1} style={styles.caps}>{label}</Text>
          <SectionChevron collapsed={collapsed} shown={arrowShown(collapsed, sectionHovered, hovered)} color={color} />
          <Column weight={1} />
          <ActivityDot activity={unread ? 'unread' : working ? 'working' : null} />
        </Pressable>,
      )}
    </View>
  );
}
