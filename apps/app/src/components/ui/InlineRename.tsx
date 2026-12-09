import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, type NativeSyntheticEvent, type StyleProp, type TextInputKeyPressEventData, type TextStyle, type ViewStyle } from 'react-native';
import { logError } from '../../lib/log.js';

const SETTLE_MS = 300;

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
  const input = useRef<TextInput | null>(null);
  const startedAt = useRef(0);
  const editing = edit.draft !== null && onRename !== undefined;
  useEffect(() => {
    if (!editing) return undefined;
    closed.current = false;
    startedAt.current = Date.now();
    const timer = setTimeout(() => { input.current?.focus(); }, 0);
    return () => { clearTimeout(timer); };
  }, [editing]);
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
  const blur = (): void => {
    if (Date.now() - startedAt.current < SETTLE_MS) {
      input.current?.focus();
      return;
    }
    finish();
  };
  if (editing)
    return (
      <TextInput ref={input} value={edit.draft ?? ''} accessibilityLabel={label} selectTextOnFocus onChangeText={edit.set}
        onSubmitEditing={finish} onBlur={blur} onKeyPress={onKeyPress} style={[inputStyle, styles.input]} />
    );
  const title = children(saving ?? value);
  if (!pressToEdit || onRename === undefined || saving !== null) return title;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { edit.set(value); }} style={style}>
      {title}
    </Pressable>
  );
}
