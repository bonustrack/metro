import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Pressable } from '@stage-labs/kit/react-native/pressable';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { PANE_GUTTER } from '../ui/sizes.js';
import { useIsNarrow } from '../../lib/media.js';
import { setUnreadOnly } from '../../lib/unread-filter.js';

const styles = StyleSheet.create({
  pill: { height: 23, paddingLeft: 8, paddingRight: 8 },
  text: { userSelect: 'none' },
});

function Pill({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={selected} onPress={onPress}>
      <Badge label={label} size="md" fontWeight="normal" color={selected ? palette.bg : palette.text} background={selected ? palette.link : palette.border} style={styles.pill} textStyle={styles.text} />
    </Pressable>
  );
}

export function UnreadFilter({ on }: { on: boolean }): ReactNode {
  return (
    <Row gap={8} padding={{ x: PANE_GUTTER, top: useIsNarrow() ? 14 : 8, bottom: 14 }}>
      <Pill label="All" selected={!on} onPress={() => { setUnreadOnly(false); }} />
      <Pill label="Unread" selected={on} onPress={() => { setUnreadOnly(!on); }} />
    </Row>
  );
}
