import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { SkeletonLine } from './RowsSkeleton.js';
import type { Tone } from '../../lib/tone.js';
import { SHRINK } from '../../lib/style.js';
import { selectedColor } from '../../lib/theme.js';

const CHEVRON = 20;
const SUBTITLE_PENDING = 160;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 60, borderBottomWidth: 1 },
  chevron: { marginLeft: -6 },
});

interface ItemProps {
  title: string;
  subtitle?: ReactNode;
  subtitleTone?: Tone;
  subtitlePending?: boolean;
  detail?: string;
  detailTone?: Tone;
  detailLines?: number;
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

type LinesProps = Pick<ItemProps, 'title' | 'subtitle' | 'subtitleTone' | 'subtitlePending' | 'detail' | 'detailTone' | 'detailLines' | 'danger'>;

function Subtitle({ subtitle, tone, pending }: { subtitle: ReactNode; tone: Tone; pending: boolean }): ReactNode {
  if (pending) return <SkeletonLine width={SUBTITLE_PENDING} />;
  if (subtitle === undefined) return null;
  return (
    <Text size="xs" color={tone} numberOfLines={2}>
      {subtitle}
    </Text>
  );
}

function Lines({ title, subtitle, subtitleTone = 'secondary', subtitlePending = false, detail, detailTone = 'secondary', detailLines = 1, danger = false }: LinesProps): ReactNode {
  return (
    <Column weight={1} minWidth={0} gap={2}>
      <Text size="md" color={danger ? 'danger' : undefined} numberOfLines={2}>
        {title}
      </Text>
      <Subtitle subtitle={subtitle} tone={subtitleTone} pending={subtitlePending} />
      {detail === undefined ? null : (
        <Text size="xs" color={detailTone} numberOfLines={detailLines}>
          {detail}
        </Text>
      )}
    </Column>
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
  const palette = useKitPalette();
  const opens = href !== undefined || onPress !== undefined;
  const chevron = props.chevron ?? (opens && trailing === undefined);
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }, props.selected === true ? { backgroundColor: selectedColor(palette) } : null]);
  const body = (
    <>
      {leading}
      <Lines {...props} />
      {value === undefined ? null : <Value value={value} tone={valueTone} />}
      {trailing}
      {chevron ? (
        <View style={styles.chevron}>
          <Icon name="chevronRight" size={CHEVRON} color={palette.sub} />
        </View>
      ) : null}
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
