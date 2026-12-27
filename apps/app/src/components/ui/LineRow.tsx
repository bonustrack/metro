import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { PressLink, RouteLink } from '../RouteLink.js';
import { InlineRename, type RenameEdit } from './InlineRename.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import { PANE_GUTTER } from './sizes.js';
import { SHRINK } from '../../lib/style.js';

export const LINE_ROW = 42;

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: LINE_ROW },
  bleed: { marginHorizontal: -PANE_GUTTER },
  input: { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.md },
});

export interface LineRename {
  edit: RenameEdit;
  label: string;
  onRename: (name: string) => Promise<unknown>;
}

interface LineRowProps {
  title: string;
  trailing?: ReactNode;
  selected?: boolean;
  muted?: boolean;
  bleed?: boolean;
  to: string | (() => void);
  onContextMenu?: (point: ContextMenuPoint) => void;
  rename?: LineRename;
}

export function LineRow({ title, trailing, selected = false, muted = false, bleed = false, to, onContextMenu, rename }: LineRowProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.line, bleed ? styles.bleed : null, selected ? { backgroundColor: palette.border } : null]);
  if (rename !== undefined && rename.edit.draft !== null)
    return (
      <View style={frame}>
        <InlineRename value={title} label={rename.label} edit={rename.edit} inputStyle={[styles.input, { color: palette.link }]} onRename={rename.onRename} pressToEdit={false}>
          {() => null}
        </InlineRename>
        {trailing}
      </View>
    );
  const line = (
    <>
      <Text size="md" color={muted ? 'secondary' : undefined} numberOfLines={1} style={SHRINK}>{title}</Text>
      <Column weight={1} />
      {trailing}
    </>
  );
  if (typeof to === 'function') return <PressLink label={title} style={frame} onPress={to} onContextMenu={onContextMenu}>{line}</PressLink>;
  return <RouteLink to={to} label={title} style={frame} onContextMenu={onContextMenu}>{line}</RouteLink>;
}

export function LineRowSkeleton({ title, trailing, bleed = false }: { title: SkeletonWidth; trailing?: ReactNode; bleed?: boolean }): ReactNode {
  return (
    <View style={StyleSheet.flatten([styles.line, bleed ? styles.bleed : null])}>
      <SkeletonText size="md" width={title} />
      <Column weight={1} />
      {trailing}
    </View>
  );
}
