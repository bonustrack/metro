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
  size?: ChoiceSize;
  onChange: (value: T) => void;
}

type ChoiceSize = 'md' | 'sm';

const FRAME = { gap: 2, padding: 3, radius: 999 } as const;

const styles = StyleSheet.create({
  opt: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999 },
  small: { paddingVertical: 3, paddingHorizontal: 10 },
  off: { opacity: 0.6 },
  ghost: { color: 'transparent' },
});

export function ChoiceSkeleton({ options, size = 'md' }: { options: readonly { label: string }[]; size?: ChoiceSize }): ReactNode {
  const fill = StyleSheet.flatten([SELF, { backgroundColor: shapeColor(useKitPalette()) }]);
  return (
    <Row {...FRAME} style={fill} accessibilityLabel="Loading">
      {options.map((option) => (
        <View key={option.label} style={[styles.opt, size === 'sm' ? styles.small : null]}>
          <Text size={size === 'sm' ? 'xs' : 'md'} numberOfLines={1} style={styles.ghost}>
            {option.label}
          </Text>
        </View>
      ))}
    </Row>
  );
}

export function Choice<T extends string>({ label, value, options, disabled = false, size = 'md', onChange }: ChoiceProps<T>): ReactNode {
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
            style={[styles.opt, size === 'sm' ? styles.small : null, selected ? on : null, off ? styles.off : null]}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
          >
            <Text size={size === 'sm' ? 'xs' : 'md'} color={selected ? 'link' : 'secondary'} numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

const SELF = { alignSelf: 'flex-start' } as const;
