import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { shapeColor } from '../lib/theme.js';

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}

const FRAME = { gap: 2, padding: 3, radius: 999 } as const;

const styles = StyleSheet.create({
  opt: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999 },
  off: { opacity: 0.6 },
  ghost: { color: 'transparent' },
});

export function ChoiceSkeleton({ options }: { options: readonly { label: string }[] }): ReactNode {
  const fill = StyleSheet.flatten([SELF, { backgroundColor: shapeColor(useKitPalette()) }]);
  return (
    <Row {...FRAME} style={fill} accessibilityLabel="Loading">
      {options.map((option) => (
        <View key={option.label} style={styles.opt}>
          <Text size="md" numberOfLines={1} style={styles.ghost}>
            {option.label}
          </Text>
        </View>
      ))}
    </Row>
  );
}

export function Choice<T extends string>({ label, value, options, disabled = false, onChange }: ChoiceProps<T>): ReactNode {
  const palette = useKitPalette();
  const on = { backgroundColor: palette.bg };
  return (
    <Row accessibilityRole="radiogroup" accessibilityLabel={label} {...FRAME} surface="raised" style={SELF}>
      {options.map((option) => {
        const selected = option.value === value;
        const off = disabled || option.disabled === true;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: off }}
            disabled={off}
            style={[styles.opt, selected ? on : null, off ? styles.off : null]}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
          >
            <Text size="md" color={selected ? 'link' : 'secondary'} numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

const SELF = { alignSelf: 'flex-start' } as const;
