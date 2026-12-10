import { type ReactNode, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { Text, type TextSizeToken, type TextWeight } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { shapeColor } from '../../lib/theme.js';

export type SkeletonWidth = number | `${number}%`;

export const SKELETON_RADIUS = 4;

const SWITCH = { width: 44, height: 26 } as const;
const CALIBRE_CAP_HEIGHT = 0.614;
const CALIBRE_LINE_HEIGHT = 1.2;
const LAST_LINE = '62%';
const NO_BREAK_SPACE = '\u00a0';
const LOADING = 'Loading';

const styles = StyleSheet.create({
  line: { flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  ghost: { color: 'transparent' },
  bar: { position: 'absolute', left: 0, right: 0, top: '50%' },
  sample: { alignSelf: 'flex-start', flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  sampleBar: { position: 'absolute', left: 0 },
  block: { maxWidth: '100%' },
});

interface TextShape {
  size?: TextSizeToken;
  fontWeight?: TextWeight;
}

type SkeletonTextProps = TextShape & ({ width: SkeletonWidth | readonly SkeletonWidth[]; sample?: never } | { sample: string; numberOfLines?: number; width?: never });

function barStyle(size: TextSizeToken, fill: string): ViewStyle {
  const height = Math.round(FONT_SIZE[size] * CALIBRE_CAP_HEIGHT);
  return StyleSheet.flatten([styles.bar, { height, marginTop: -height / 2, borderRadius: SKELETON_RADIUS, backgroundColor: fill }]);
}

function Line({ size, fontWeight, width, bar }: { size: TextSizeToken; fontWeight: TextWeight | undefined; width: SkeletonWidth; bar: ViewStyle }): ReactNode {
  return (
    <View style={StyleSheet.flatten([styles.line, { width }])} accessibilityLabel={LOADING}>
      <Text size={size} fontWeight={fontWeight} numberOfLines={1} style={styles.ghost}>
        {NO_BREAK_SPACE}
      </Text>
      <View style={bar} />
    </View>
  );
}

function sampleBars(size: TextSizeToken, height: number, fill: string): ReactNode[] {
  const count = height > 0 ? Math.max(1, Math.round(height / (FONT_SIZE[size] * CALIBRE_LINE_HEIGHT))) : 0;
  const bar = Math.round(FONT_SIZE[size] * CALIBRE_CAP_HEIGHT);
  return Array.from({ length: count }, (_, index) => {
    const top = (height / count) * (index + 0.5) - bar / 2;
    const shape = { top, height: bar, borderRadius: SKELETON_RADIUS, backgroundColor: fill, width: count > 1 && index === count - 1 ? LAST_LINE : '100%' } as const;
    return <View key={index} style={StyleSheet.flatten([styles.sampleBar, shape])} />;
  });
}

function SampleLines({ size, fontWeight, sample, numberOfLines }: Required<Pick<TextShape, 'size'>> & Pick<TextShape, 'fontWeight'> & { sample: string; numberOfLines: number | undefined }): ReactNode {
  const fill = shapeColor(useKitPalette());
  const [height, setHeight] = useState(0);
  const onLayout = (event: LayoutChangeEvent): void => {
    setHeight(event.nativeEvent.layout.height);
  };
  return (
    <View style={styles.sample} accessibilityLabel={LOADING}>
      <Text size={size} fontWeight={fontWeight} numberOfLines={numberOfLines} style={styles.ghost} onLayout={onLayout} aria-hidden selectable={false}>
        {sample}
      </Text>
      {sampleBars(size, height, fill)}
    </View>
  );
}

export function SkeletonText({ size = 'md', fontWeight, ...shape }: SkeletonTextProps): ReactNode {
  const bar = barStyle(size, shapeColor(useKitPalette()));
  if (shape.sample !== undefined) return <SampleLines size={size} fontWeight={fontWeight} sample={shape.sample} numberOfLines={shape.numberOfLines} />;
  const widths = typeof shape.width === 'number' || typeof shape.width === 'string' ? [shape.width] : shape.width;
  const lines = widths.map((line, index) => <Line key={`${String(index)}:${String(line)}`} size={size} fontWeight={fontWeight} width={line} bar={bar} />);
  return lines.length === 1 ? lines[0] : <View>{lines}</View>;
}

interface SkeletonBlockProps {
  width: SkeletonWidth;
  height: number;
  radius?: number;
}

export function Skeleton({ children }: { children: ReactNode }): ReactNode {
  return (
    <View role="group" aria-busy aria-label={LOADING}>
      {children}
    </View>
  );
}

export function SkeletonBlock({ width, height, radius = 0 }: SkeletonBlockProps): ReactNode {
  const block = StyleSheet.flatten([styles.block, { width, height, borderRadius: radius, backgroundColor: shapeColor(useKitPalette()) }]);
  return <View style={block} accessibilityLabel={LOADING} />;
}

export function SwitchSkeleton(): ReactNode {
  return <SkeletonBlock width={SWITCH.width} height={SWITCH.height} radius={SWITCH.height / 2} />;
}
