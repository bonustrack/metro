import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import type { Tone } from '../../lib/tone.js';
import { SHRINK } from '../../lib/style.js';
import { selectedColor } from '../../lib/theme.js';

const CHEVRON = 20;
const SUBTITLE_PENDING = 160;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 60, borderBottomWidth: 1 },
  chevron: { marginLeft: -6, width: CHEVRON, height: CHEVRON },
});

interface ItemProps {
  title: string;
  subtitle?: ReactNode;
  subtitleTone?: Tone;
  compact?: boolean;
  subtitlePending?: boolean | string;
  detail?: string;
  detailTone?: Tone;
  detailLines?: number;
  detailPending?: SkeletonWidth;
  leading?: ReactNode;
  value?: string;
  valueTone?: Tone;
  trailing?: ReactNode;
  href?: string;
  onPress?: () => void;
  chevron?: boolean;
  danger?: boolean;
  selected?: boolean;
  label?: string;
}

type LinesProps = Pick<ItemProps, 'title' | 'subtitle' | 'subtitleTone' | 'compact' | 'subtitlePending' | 'detail' | 'detailTone' | 'detailLines' | 'detailPending' | 'danger'>;

function useRowFrame(selected: boolean): ViewStyle {
  const palette = useKitPalette();
  return StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }, selected ? { backgroundColor: selectedColor(palette) } : null]);
}

function LinesFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column weight={1} minWidth={0} gap={2}>
      {children}
    </Column>
  );
}

function ChevronSlot({ icon }: { icon: boolean }): ReactNode {
  const palette = useKitPalette();
  return <View style={styles.chevron}>{icon ? <Icon name="chevronRight" size={CHEVRON} color={palette.sub} /> : null}</View>;
}

function Subtitle({ subtitle, tone, lines = 2, pending }: { subtitle: ReactNode; tone: Tone; lines?: number; pending: boolean | string }): ReactNode {
  if (typeof pending === 'string') return <SkeletonText size="xs" sample={pending} numberOfLines={lines} />;
  if (pending) return <SkeletonText size="xs" width={SUBTITLE_PENDING} />;
  if (subtitle === undefined) return null;
  return (
    <Text size="xs" color={tone} numberOfLines={lines}>
      {subtitle}
    </Text>
  );
}

function Detail({ detail, tone, lines, pending }: { detail: string | undefined; tone: Tone; lines: number; pending: SkeletonWidth | undefined }): ReactNode {
  if (pending !== undefined) return <SkeletonText size="xs" width={pending} />;
  if (detail === undefined) return null;
  return (
    <Text size="xs" color={tone} numberOfLines={lines}>
      {detail}
    </Text>
  );
}

function Lines({ title, subtitle, subtitleTone = 'secondary', compact = false, subtitlePending = false, detail, detailTone = 'secondary', detailLines = 1, detailPending, danger = false }: LinesProps): ReactNode {
  return (
    <LinesFrame>
      <Text size="md" color={danger ? 'danger' : undefined} numberOfLines={compact ? 1 : 2}>
        {title}
      </Text>
      <Subtitle subtitle={subtitle} tone={subtitleTone} lines={compact ? 1 : 2} pending={subtitlePending} />
      <Detail detail={detail} tone={detailTone} lines={detailLines} pending={detailPending} />
    </LinesFrame>
  );
}

function Value({ value, tone }: { value: string; tone: Tone | undefined }): ReactNode {
  const palette = useKitPalette();
  return (
    <Text size="md" color={tone ?? palette.text} numberOfLines={1} style={SHRINK}>
      {value}
    </Text>
  );
}

export function Item(props: ItemProps): ReactNode {
  const { leading, value, valueTone, trailing, href, onPress, label = props.title } = props;
  const opens = href !== undefined || onPress !== undefined;
  const chevron = props.chevron ?? (opens && trailing === undefined);
  const frame = useRowFrame(props.selected === true);
  const body = (
    <>
      {leading}
      <Lines {...props} />
      {value === undefined ? null : <Value value={value} tone={valueTone} />}
      {trailing}
      {chevron ? <ChevronSlot icon /> : null}
    </>
  );
  if (href !== undefined)
    return (
      <RouteLink to={href} label={label} style={frame}>
        {body}
      </RouteLink>
    );
  if (onPress !== undefined)
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={frame}>
        {body}
      </Pressable>
    );
  return <View style={frame}>{body}</View>;
}

export interface ItemSkeletonProps {
  title: SkeletonWidth;
  subtitle?: SkeletonWidth | readonly SkeletonWidth[];
  subtitleText?: string;
  detail?: SkeletonWidth;
  value?: SkeletonWidth;
  leading?: ReactNode;
  trailing?: ReactNode;
  chevron?: boolean;
}

export function ItemSkeleton({ title, subtitle, subtitleText, detail, value, leading, trailing, chevron = false }: ItemSkeletonProps): ReactNode {
  return (
    <View style={useRowFrame(false)}>
      {leading}
      <LinesFrame>
        <SkeletonText size="md" width={title} />
        {subtitleText === undefined ? null : <Subtitle subtitle={subtitleText} tone="secondary" pending={false} />}
        {subtitle === undefined ? null : <SkeletonText size="xs" width={subtitle} />}
        {detail === undefined ? null : <SkeletonText size="xs" width={detail} />}
      </LinesFrame>
      {value === undefined ? null : <SkeletonText size="md" width={value} />}
      {trailing}
      {chevron ? <ChevronSlot icon={false} /> : null}
    </View>
  );
}
