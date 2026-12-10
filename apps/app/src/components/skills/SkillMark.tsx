import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { GitHubMark } from '../GitHubMark.js';
import { Icon, type IconName } from '../Icon.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { ICON_SIZE, ROUND_BUTTON_SIZE } from '../ui/sizes.js';

const TILE = 32;
const TILE_RADIUS = 8;

const styles = StyleSheet.create({ tile: { width: TILE, height: TILE, minWidth: TILE, borderRadius: TILE_RADIUS, alignItems: 'center', justifyContent: 'center' } });

function Tile({ children }: { children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return <View style={StyleSheet.flatten([styles.tile, { backgroundColor: palette.inputBg }])}>{children}</View>;
}

export function SourcesMark(): ReactNode {
  const palette = useKitPalette();
  return (
    <Tile>
      <GitHubMark size={ICON_SIZE.md} color={palette.text} />
    </Tile>
  );
}

export function FileMark({ icon }: { icon: IconName }): ReactNode {
  const palette = useKitPalette();
  return (
    <Tile>
      <Icon name={icon} size={ICON_SIZE.md} color={palette.sub} />
    </Tile>
  );
}

export function SkillMark({ skill }: { skill: Pick<SkillRow, 'origin'> }): ReactNode {
  return skill.origin === 'github' ? <SourcesMark /> : <FileMark icon="book" />;
}

export function MarkSkeleton(): ReactNode {
  return <SkeletonBlock width={TILE} height={TILE} radius={TILE_RADIUS} />;
}

export function MenuSkeleton(): ReactNode {
  return <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;
}
