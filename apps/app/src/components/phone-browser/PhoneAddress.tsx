import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, TextInput } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Phone } from '@metro-labs/client/phone/phone';

const HEIGHT = 40;

const styles = StyleSheet.create({
  field: { flexGrow: 1, flexShrink: 1, minWidth: 0, height: HEIGHT, borderRadius: HEIGHT / 2, paddingHorizontal: 16, paddingVertical: 0, justifyContent: 'center' },
  input: { fontSize: 16, borderWidth: 0, outlineWidth: 0, outlineStyle: 'solid' },
  alone: { flexGrow: 0 },
});

export function PhoneAddress({ phone, url }: { phone: Phone; url: string }): ReactNode {
  const palette = useKitPalette();
  const [draft, setDraft] = useState<string | null>(null);
  const alone = url === '';
  const field = [styles.field, { backgroundColor: palette.border }];
  const go = (): void => {
    if (draft !== null) phone.visit(draft);
    setDraft(null);
  };
  if (draft === null && !alone)
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Edit the address" onPress={() => { setDraft(url); }} style={field}>
        <Text size="sm" numberOfLines={1}>{url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '')}</Text>
      </Pressable>
    );
  return (
    <TextInput value={draft ?? ''} accessibilityLabel="Address" placeholder="Search or type an address" placeholderTextColor={palette.sub} autoFocus={!alone} selectTextOnFocus
      autoCapitalize="none" autoCorrect={false} keyboardType="web-search" returnKeyType="go" onChangeText={setDraft} onSubmitEditing={go} onBlur={() => { if (!alone) setDraft(null); }}
      style={[field, styles.input, { color: palette.link }, alone ? styles.alone : null]} />
  );
}
