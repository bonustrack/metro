import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FormField, FormFieldSkeleton } from './FormField.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { GROW } from '../lib/style.js';

const EDITOR = { minHeight: 420, lineHeight: 22 } as const;
const NO_ASSIST = { multiline: true, autoCapitalize: 'none', autoCorrect: false, spellCheck: false } as const;

const styles = StyleSheet.create({
  area: { minHeight: EDITOR.minHeight },
  line: { height: EDITOR.lineHeight, justifyContent: 'center' },
});

const AREA = [GROW, styles.area];

interface TextEditorProps {
  label: string;
  labelHidden?: boolean;
  name: string;
  value: string;
  disabled: boolean;
  onChangeText: (text: string) => void;
}

export function TextEditor({ label, labelHidden = false, name, value, disabled, onChangeText }: TextEditorProps): ReactNode {
  return <FormField label={label} labelHidden={labelHidden} name={name} value={value} disabled={disabled} onChangeText={onChangeText} style={[GROW, EDITOR]} inputProps={NO_ASSIST} />;
}

export function TextEditorSkeleton({ label, lines }: { label: string; lines: readonly SkeletonWidth[] }): ReactNode {
  return (
    <Skeleton>
      <FormFieldSkeleton label={label}>
        <View style={AREA}>
          {lines.map((width, at) => (
            <View key={`${String(at)}:${String(width)}`} style={styles.line}>
              <SkeletonText size="md" width={width} />
            </View>
          ))}
        </View>
      </FormFieldSkeleton>
    </Skeleton>
  );
}
