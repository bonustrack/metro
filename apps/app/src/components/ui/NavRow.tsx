import { type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { ICON_SIZE, PANE_GUTTER } from './sizes.js';
import { SHRINK } from '../../lib/style.js';

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: 42 },
});

interface NavRowProps {
  title: string;
  icon: IconName;
  selected?: boolean;
  trailing?: ReactNode;
  href?: string;
  onPress?: () => void;
}

export function NavRow({ title, icon, selected = false, trailing, href, onPress }: NavRowProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, selected ? { backgroundColor: palette.border } : null]);
  const face = (
    <>
      <Icon name={icon} size={ICON_SIZE.md} color={selected ? palette.link : palette.text} />
      <Text size="md" numberOfLines={1} style={SHRINK}>{title}</Text>
      <Column weight={1} />
      {trailing}
    </>
  );
  if (href !== undefined) return <RouteLink to={href} label={title} style={frame}>{face}</RouteLink>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={frame}>
      {face}
    </Pressable>
  );
}
