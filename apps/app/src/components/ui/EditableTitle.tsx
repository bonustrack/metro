import { type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { InlineRename, useRenameEdit } from './InlineRename.js';

const TITLE_SIZE = FONT_SIZE['2xl'];

const styles = StyleSheet.create({
  title: { fontFamily: fontName.head, fontSize: TITLE_SIZE, lineHeight: Math.round(TITLE_SIZE * 1.25), padding: 0, margin: 0 },
  input: { width: '100%' },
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
  return (
    <InlineRename value={value} label={label} edit={edit} inputStyle={[styles.title, styles.input, color]} onRename={onRename}>
      {(shown) => (
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, color]}>
          {shown}
        </Text>
      )}
    </InlineRename>
  );
}
