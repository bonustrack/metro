import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { hideRailTip, topTip } from '../shell/RailTip.js';

const DOT = 8;
const RING = 2;
const FULL = DOT + 2 * RING;

const styles = StyleSheet.create({
  dot: { position: 'absolute', right: -RING, bottom: -RING, width: FULL, height: FULL, borderRadius: FULL / 2, borderWidth: RING },
});

export const AgentClosedContext = createContext<string | null>(null);

export function ClosedDot({ ring }: { ring?: string }): ReactNode {
  const palette = useKitPalette();
  const dot = StyleSheet.flatten([styles.dot, { backgroundColor: palette.danger, borderColor: ring ?? palette.bg }]);
  return <View pointerEvents="none" style={dot} />;
}

function Marked({ why, children }: { why: string; children: ReactNode }): ReactNode {
  const tip = topTip(why);
  useEffect(() => hideRailTip, []);
  return (
    <View accessibilityHint={why} onPointerEnter={tip.onHoverIn} onPointerLeave={tip.onHoverOut}>
      {children}
      <ClosedDot />
    </View>
  );
}

export function AgentMark({ children }: { children: ReactNode }): ReactNode {
  const why = useContext(AgentClosedContext);
  return why === null ? children : <Marked why={why}>{children}</Marked>;
}
