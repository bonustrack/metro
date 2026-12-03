import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { RouteLink } from '../RouteLink.js';
import { PANE_GUTTER } from './sizes.js';
import { SHRINK } from '../../lib/style.js';

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: 42 },
  bleed: { marginHorizontal: -PANE_GUTTER },
});

interface LineRowProps {
  title: string;
  trailing?: ReactNode;
  selected?: boolean;
  bleed?: boolean;
  href: string;
  onContextMenu?: (point: ContextMenuPoint) => void;
}

export function LineRow({ title, trailing, selected = false, bleed = false, href, onContextMenu }: LineRowProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.line, bleed ? styles.bleed : null, selected ? { backgroundColor: palette.border } : null]);
  return (
    <RouteLink to={href} label={title} style={frame} onContextMenu={onContextMenu}>
      <Text size="md" numberOfLines={1} style={SHRINK}>{title}</Text>
      <Column weight={1} />
      {trailing}
    </RouteLink>
  );
}
