import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { ICON_SIZE } from '../ui/sizes.js';

const SLOT = 24;

const styles = StyleSheet.create({
  slot: { width: SLOT, height: SLOT, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
});

export function IconPress({ icon, label, color, busy = false, disabled = false, onPress }: { icon: IconName; label: string; color: string; busy?: boolean; disabled?: boolean; onPress: () => void }): ReactNode {
  if (busy)
    return (
      <View style={styles.slot}>
        <Spinner />
      </View>
    );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.slot, pressed ? styles.pressed : null]}>
      <Icon name={icon} size={ICON_SIZE.md} color={color} />
    </Pressable>
  );
}
