import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';

const styles = StyleSheet.create({
  icon: { width: 31, height: 28, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -3, right: -3 },
});

export function TabIcon({ icon, active, count = 0 }: { icon: IconName; active: boolean; count?: number }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  return (
    <View style={styles.icon} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <Icon name={icon} size={ICON_SIZE.lg} color={active || hovered ? palette.link : palette.text} />
      {count > 0 ? <View style={styles.badge}><CountPill count={count} /></View> : null}
    </View>
  );
}
