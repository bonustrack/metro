import { type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { AvatarDot } from './AvatarDot.js';
import { SkeletonText } from './Skeleton.js';
import { PANE_GUTTER } from './sizes.js';
import type { DotTone, Tone } from '../../lib/tone.js';
import { SHRINK } from '../../lib/style.js';

const LINE_PENDING = 160;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: PANE_GUTTER, minHeight: 62 },
  single: { paddingVertical: 9, minHeight: 42 },
});

interface ListPaneRowProps {
  title: string;
  line?: string;
  lineTone?: Tone;
  linePending?: boolean;
  avatar?: ReactNode;
  dot?: DotTone | null;
  mark?: IconName;
  trailing?: ReactNode;
  selected?: boolean;
  href: string;
}

function PaneLine({ text, tone, pending }: { text: string | undefined; tone: Tone; pending: boolean }): ReactNode {
  if (pending) return <SkeletonText size="xs" width={LINE_PENDING} />;
  if (text === undefined) return null;
  return (
    <Text size="xs" color={tone} numberOfLines={1}>
      {text}
    </Text>
  );
}

function frameOf(single: boolean, fill: string | null): ViewStyle {
  return StyleSheet.flatten([styles.row, single ? styles.single : null, fill === null ? null : { backgroundColor: fill }]);
}

export function ListPaneRow({ title, line, lineTone = 'secondary', linePending = false, avatar, dot = null, mark, trailing, selected = false, href }: ListPaneRowProps): ReactNode {
  const palette = useKitPalette();
  const fill = selected ? palette.border : palette.bg;
  const frame = frameOf(line === undefined && !linePending, selected ? fill : null);
  return (
    <RouteLink to={href} label={title} style={frame}>
      {avatar === undefined ? null : (
        <AvatarDot dot={dot} mark={mark} ring={fill}>
          {avatar}
        </AvatarDot>
      )}
      <Column weight={1} minWidth={0}>
        <Row align="center" justify="spaceBetween" gap={10}>
          <Text size="md" numberOfLines={1} style={SHRINK}>
            {title}
          </Text>
          {trailing}
        </Row>
        <PaneLine text={line} tone={lineTone} pending={linePending} />
      </Column>
    </RouteLink>
  );
}
