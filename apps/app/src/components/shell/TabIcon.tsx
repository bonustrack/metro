import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { ShellIcon } from './ShellIcon.js';

const styles = StyleSheet.create({
  icon: { width: 31, height: 28, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -3, right: -3 },
});

export function TabIcon({ icon, active, count = 0 }: { icon: IconName; active: boolean; count?: number }): ReactNode {
  const [hovered, hover] = useHover();
  return (
    <View style={styles.icon} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <ShellIcon name={icon} lit={active || hovered} />
      {count > 0 ? <View style={styles.badge}><CountPill count={count} /></View> : null}
    </View>
  );
}
