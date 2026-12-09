import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, type NativeSyntheticEvent, type StyleProp, type TextInputKeyPressEventData, type TextStyle, type ViewStyle } from 'react-native';
import { logError } from '../../lib/log.js';

const styles = StyleSheet.create({
  input: { borderWidth: 0, backgroundColor: 'transparent', outlineWidth: 0, outlineStyle: 'solid', minWidth: 0, padding: 0, margin: 0 },
});

export interface RenameEdit {
  draft: string | null;
  set: (draft: string | null) => void;
}

export function useRenameEdit(): RenameEdit {
  const [draft, set] = useState<string | null>(null);
  return { draft, set };
}

interface InlineRenameProps {
  value: string;
  label: string;
  edit: RenameEdit;
  inputStyle: StyleProp<TextStyle>;
  onRename?: (name: string) => Promise<unknown>;
  pressToEdit?: boolean;
  style?: StyleProp<ViewStyle>;
  children: (shown: string) => ReactNode;
}

export function InlineRename({ value, label, edit, inputStyle, onRename, pressToEdit = true, style, children }: InlineRenameProps): ReactNode {
  const [saving, setSaving] = useState<string | null>(null);
  const closed = useRef(false);
  const close = (): string | null => {
    if (closed.current) return null;
    closed.current = true;
    edit.set(null);
    return edit.draft?.trim() ?? '';
  };
  const finish = (): void => {
    const name = close();
    if (onRename === undefined || name === null || name === '' || name === value) return;
    setSaving(name);
    onRename(name)
      .catch(logError('rename'))
      .finally(() => { setSaving(null); });
  };
  const onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): void => {
    if (event.nativeEvent.key === 'Escape') close();
  };
  const start = (): void => {
    closed.current = false;
    edit.set(value);
  };
  if (edit.draft !== null && onRename !== undefined)
    return (
      <TextInput value={edit.draft} accessibilityLabel={label} autoFocus selectTextOnFocus onFocus={() => { closed.current = false; }} onChangeText={edit.set}
        onSubmitEditing={finish} onBlur={finish} onKeyPress={onKeyPress} style={[inputStyle, styles.input]} />
    );
  const title = children(saving ?? value);
  if (!pressToEdit || onRename === undefined || saving !== null) return title;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={start} style={style}>
      {title}
    </Pressable>
  );
}
