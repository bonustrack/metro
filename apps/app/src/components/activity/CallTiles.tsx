import { type ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { SkeletonText } from '../ui/Skeleton.js';
import type { StatTile } from '../../lib/call-stats.js';
import { useIsNarrow } from '../../lib/media.js';

const VALUE_PENDING = [56, 44, 48, 32, 52, 60];
const DETAIL_PENDING = [112, 72, 96, 104, 140, 128];

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  tile: { gap: 2, paddingVertical: 12, paddingRight: 16, borderTopWidth: 1 },
  wide: { flexGrow: 1, flexBasis: 0, minWidth: 120 },
  half: { width: '50%' },
});

function useTileFrame(narrow: boolean): ViewStyle {
  const palette = useKitPalette();
  return StyleSheet.flatten([styles.tile, narrow ? styles.half : styles.wide, { borderTopColor: palette.border }]);
}

function Label({ text }: { text: string }): ReactNode {
  return (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {text}
    </Text>
  );
}

function Detail({ text }: { text: string }): ReactNode {
  return (
    <Text size="xs" color="secondary" numberOfLines={2}>
      {text}
    </Text>
  );
}

function Tile({ tile, narrow }: { tile: StatTile; narrow: boolean }): ReactNode {
  return (
    <View style={useTileFrame(narrow)} accessible accessibilityLabel={`${tile.label}: ${tile.value}, ${tile.detail}`}>
      <Label text={tile.label} />
      <Text size="2xl" fontWeight="semibold" color={tile.danger ? 'danger' : undefined} numberOfLines={1}>
        {tile.value}
      </Text>
      <Detail text={tile.detail} />
    </View>
  );
}

interface PendingTile {
  label: string;
  detail: string | undefined;
  sample: string | undefined;
  index: number;
  narrow: boolean;
}

function DetailSkeleton({ detail, sample, index }: Pick<PendingTile, 'detail' | 'sample' | 'index'>): ReactNode {
  if (detail !== undefined) return <Detail text={detail} />;
  if (sample !== undefined) return <SkeletonText size="xs" sample={sample} numberOfLines={2} />;
  return <SkeletonText size="xs" width={DETAIL_PENDING[index % DETAIL_PENDING.length] ?? 112} />;
}

function TileSkeleton({ label, detail, sample, index, narrow }: PendingTile): ReactNode {
  return (
    <View style={useTileFrame(narrow)}>
      <Label text={label} />
      <SkeletonText size="2xl" fontWeight="semibold" width={VALUE_PENDING[index % VALUE_PENDING.length] ?? 48} />
      <DetailSkeleton detail={detail} sample={sample} index={index} />
    </View>
  );
}

export function CallTiles({ tiles }: { tiles: StatTile[] }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <View style={styles.grid}>
      {tiles.map((tile) => (
        <Tile key={tile.label} tile={tile} narrow={narrow} />
      ))}
    </View>
  );
}

interface CallTilesSkeletonProps {
  labels: readonly string[];
  details?: readonly (string | undefined)[];
  samples?: readonly (string | undefined)[];
}

export function CallTilesSkeleton({ labels, details, samples }: CallTilesSkeletonProps): ReactNode {
  const narrow = useIsNarrow();
  return (
    <View style={styles.grid}>
      {labels.map((label, index) => (
        <TileSkeleton key={label} label={label} detail={details?.[index]} sample={samples?.[index]} index={index} narrow={narrow} />
      ))}
    </View>
  );
}
