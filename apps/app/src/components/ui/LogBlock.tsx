import { type ReactNode } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import { List } from '@stage-labs/kit/react-native/list';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';

const LINE_HEIGHT = 22;

const styles = StyleSheet.create({
  box: { borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12 },
  line: { lineHeight: LINE_HEIGHT },
  pending: { height: LINE_HEIGHT, justifyContent: 'center' },
});

export function LogBlockSkeleton({ lines }: { lines: readonly SkeletonWidth[] }): ReactNode {
  const frame = StyleSheet.flatten([styles.box, { backgroundColor: useKitPalette().inputBg }]);
  return (
    <View style={frame}>
      {lines.map((width, index) => (
        <View key={`${String(index)}:${String(width)}`} style={styles.pending}>
          <SkeletonText size="md" width={width} />
        </View>
      ))}
    </View>
  );
}

interface LogBlockProps {
  lines?: string[];
  text?: string;
  maxHeight?: DimensionValue | null;
  muted?: boolean;
}

export function LogBlock({ lines, text, maxHeight = 360, muted = false }: LogBlockProps): ReactNode {
  const palette = useKitPalette();
  const frame = [styles.box, { backgroundColor: palette.inputBg }, maxHeight === null ? null : { maxHeight }];
  const body = text ?? (lines ?? []).join('\n');
  const content = (
    <Text size="md" color={muted ? 'secondary' : undefined} selectable style={styles.line}>
      {body}
    </Text>
  );
  return <View style={frame}>{maxHeight === null ? content : <List nestedScrollEnabled>{content}</List>}</View>;
}
