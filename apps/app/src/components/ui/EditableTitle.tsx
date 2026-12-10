import { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { useInBar } from '../shell/TopBar.js';
import { InlineRename, useRenameEdit } from './InlineRename.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';

const TITLE_SIZE = FONT_SIZE['2xl'];
const BAR_SIZE = FONT_SIZE.xl;
const TITLE_LINE = Math.round(TITLE_SIZE * 1.25);
const BAR_LINE = Math.round(BAR_SIZE * 1.25);

const styles = StyleSheet.create({
  title: { fontFamily: fontName.head, fontSize: TITLE_SIZE, lineHeight: TITLE_LINE, padding: 0, margin: 0 },
  bar: { fontFamily: fontName.sans, fontSize: BAR_SIZE, lineHeight: BAR_LINE, padding: 0, margin: 0 },
  input: { width: '100%' },
  titleLine: { height: TITLE_LINE, justifyContent: 'center' },
  barLine: { height: BAR_LINE, justifyContent: 'center' },
});

interface EditableTitleProps {
  value: string;
  label: string;
  onRename?: (name: string) => Promise<unknown>;
}

export function EditableTitle({ value, label, onRename }: EditableTitleProps): ReactNode {
  const palette = useKitPalette();
  const edit = useRenameEdit();
  const color = { color: palette.link };
  const bar = useInBar();
  const font = bar ? styles.bar : styles.title;
  return (
    <InlineRename value={value} label={label} edit={edit} inputStyle={[font, styles.input, color]} onRename={onRename}>
      {(shown) => (
        <Text accessibilityRole="header" numberOfLines={bar ? 1 : 2} style={[font, color]}>
          {shown}
        </Text>
      )}
    </InlineRename>
  );
}

export function EditableTitleSkeleton({ width }: { width: SkeletonWidth }): ReactNode {
  const bar = useInBar();
  return (
    <View style={bar ? styles.barLine : styles.titleLine}>
      {bar ? <SkeletonText size="xl" width={width} /> : <SkeletonText size="2xl" fontWeight="semibold" width={width} />}
    </View>
  );
}
