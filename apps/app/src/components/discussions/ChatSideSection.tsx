import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { contextMenuProps, type ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { PointMenu } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { arrowShown, SectionChevron } from './ChatSectionHead.js';
import { toggleChatSection, useCollapsedSections } from '../../lib/chat-sections.js';
import { toggleSideSection, type SideSectionId } from '../../lib/chat-side-view.js';
import { WEB } from '../../lib/style.js';

export const SIDE_SECTION_HEAD = 20;

const CORNER = ICON_SIZE.sm + 8;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', height: SIDE_SECTION_HEAD },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, height: SIDE_SECTION_HEAD, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  cornered: { paddingRight: CORNER },
});

interface SideSectionProps {
  id: SideSectionId;
  icon: IconName;
  label: string;
  count?: number;
  action?: (over: boolean, left: () => void) => ReactNode;
  corner?: boolean;
  children: ReactNode | ((left: () => void) => ReactNode);
}

const bodyOf = (children: SideSectionProps['children'], left: () => void): ReactNode => (typeof children === 'function' ? children(left) : children);

export function SideSection({ id, icon, label, count, action, corner = false, children }: SideSectionProps): ReactNode {
  const palette = useKitPalette();
  const collapsed = useCollapsedSections().has(id);
  const [over, section] = useHover();
  const [hovered, hover] = useHover();
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const color = hovered ? palette.link : palette.sub;
  return (
    <View onPointerEnter={section.onHoverIn} onPointerMove={section.onHoverIn} onPointerLeave={section.onHoverOut}>
      <Column gap={10}>
        <View style={[styles.bar, corner ? styles.cornered : null]}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} accessibilityLabel={label} onPress={() => { toggleChatSection(id); }}
            onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut} style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}
            onLongPress={WEB ? undefined : (event) => { setMenuAt({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }); }} {...contextMenuProps(setMenuAt)}>
            <Icon name={icon} size={ICON_SIZE.sm} color={color} />
            <Text size="2xs" color={hovered ? 'link' : 'secondary'} style={styles.caps}>{label}</Text>
            {count === undefined ? null : <CountPill count={count} soft />}
            <SectionChevron collapsed={collapsed} shown={arrowShown(collapsed, over, hovered)} color={color} />
          </Pressable>
          {action?.(over, section.onHoverOut)}
        </View>
        {collapsed ? null : bodyOf(children, section.onHoverOut)}
      </Column>
      <PointMenu at={menuAt} items={[{ label: 'Hide section', icon: 'eyeSlash', onSelect: () => { toggleSideSection(id); } }]} onClose={() => { setMenuAt(null); }} />
    </View>
  );
}
