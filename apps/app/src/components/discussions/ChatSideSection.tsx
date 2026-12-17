import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { arrowShown, SectionChevron } from './ChatSectionHead.js';
import { toggleChatSection, useCollapsedSections, type ChatSection } from '../../lib/chat-sections.js';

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
  id: ChatSection;
  icon: IconName;
  label: string;
  count?: number;
  action?: (over: boolean, left: () => void) => ReactNode;
  corner?: boolean;
  children: ReactNode;
}

export function SideSection({ id, icon, label, count, action, corner = false, children }: SideSectionProps): ReactNode {
  const palette = useKitPalette();
  const collapsed = useCollapsedSections().has(id);
  const [over, section] = useHover();
  const [hovered, hover] = useHover();
  const color = hovered ? palette.link : palette.sub;
  return (
    <View onPointerEnter={section.onHoverIn} onPointerMove={section.onHoverIn} onPointerLeave={section.onHoverOut}>
      <Column gap={10}>
        <View style={[styles.bar, corner ? styles.cornered : null]}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} accessibilityLabel={label} onPress={() => { toggleChatSection(id); }}
            onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut} style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}>
            <Icon name={icon} size={ICON_SIZE.sm} color={color} />
            <Text size="2xs" color={hovered ? 'link' : 'secondary'} style={styles.caps}>{label}</Text>
            {count === undefined ? null : <CountPill count={count} soft />}
            <SectionChevron collapsed={collapsed} shown={arrowShown(collapsed, over, hovered)} color={color} />
          </Pressable>
          {action?.(over, section.onHoverOut)}
        </View>
        {collapsed ? null : children}
      </Column>
    </View>
  );
}
