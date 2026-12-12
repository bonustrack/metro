import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { RouteLink } from '../RouteLink.js';
import { InlineRename, type RenameEdit } from './InlineRename.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import { PANE_GUTTER } from './sizes.js';
import { SHRINK } from '../../lib/style.js';

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: 42 },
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
  leading?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  bleed?: boolean;
  href: string;
  onContextMenu?: (point: ContextMenuPoint) => void;
  rename?: LineRename;
}

export function LineRow({ title, leading, trailing, selected = false, bleed = false, href, onContextMenu, rename }: LineRowProps): ReactNode {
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
  return (
    <RouteLink to={href} label={title} style={frame} onContextMenu={onContextMenu}>
      <Row align="center" gap={6} style={SHRINK}>
        {leading}
        <Text size="md" numberOfLines={1} style={SHRINK}>{title}</Text>
      </Row>
      <Column weight={1} />
      {trailing}
    </RouteLink>
  );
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
