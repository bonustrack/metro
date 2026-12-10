import { type ReactNode, useRef } from 'react';
import { Pressable, StyleSheet, View, type TextInput } from 'react-native';
import { TextField, type TextFieldProps } from '@stage-labs/kit/react-native/text-field';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';

const INPUT_HEIGHT = 24;

const styles = StyleSheet.create({
  box: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2, paddingTop: 8, paddingHorizontal: 16, paddingBottom: 12, borderRadius: 4 },
  input: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    minHeight: INPUT_HEIGHT,
    minWidth: 0,
    fontFamily: fontName.sans,
    fontSize: FONT_SIZE.md,
  },
  pending: { minHeight: INPUT_HEIGHT, justifyContent: 'center' },
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
});

interface FormFieldProps extends TextFieldProps {
  label: string;
  labelHidden?: boolean;
}

function Label({ text, hidden, id }: { text: string; hidden: boolean; id?: string }): ReactNode {
  return (
    <Text nativeID={id} size="xs" color="secondary" style={hidden ? styles.hidden : undefined}>
      {text}
    </Text>
  );
}

export function FormField({ label, labelHidden = false, style, ...props }: FormFieldProps): ReactNode {
  const palette = useKitPalette();
  const input = useRef<TextInput>(null);
  const box = [styles.box, { backgroundColor: palette.border }];
  return (
    <Pressable
      accessible={false}
      style={box}
      onPress={() => {
        input.current?.focus();
      }}
    >
      <Label text={label} hidden={labelHidden} id={props.name === undefined ? undefined : `label-${props.name}`} />
      <TextField ref={input} {...props} style={[styles.input, style]} />
    </Pressable>
  );
}

interface FormFieldSkeletonProps {
  label: string;
  labelHidden?: boolean;
  value?: SkeletonWidth;
  children?: ReactNode;
}

export function FormFieldSkeleton({ label, labelHidden = false, value, children }: FormFieldSkeletonProps): ReactNode {
  const palette = useKitPalette();
  const box = StyleSheet.flatten([styles.box, { backgroundColor: palette.border }]);
  const line = <View style={styles.pending}>{value === undefined ? null : <SkeletonText size="md" width={value} />}</View>;
  return (
    <View style={box}>
      <Label text={label} hidden={labelHidden} />
      {children ?? line}
    </View>
  );
}
