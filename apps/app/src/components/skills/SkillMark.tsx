import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { GitHubMark } from '../GitHubMark.js';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';

const TILE = 32;

const styles = StyleSheet.create({ tile: { width: TILE, height: TILE, minWidth: TILE, borderRadius: 8, alignItems: 'center', justifyContent: 'center' } });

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
