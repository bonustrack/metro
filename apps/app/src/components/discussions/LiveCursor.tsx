import type { ReactNode } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Circle, Path, Svg } from 'react-native-svg';
import type { BrowserCursor } from '@metro-labs/core/browser';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Size } from '../../lib/image-zoom.js';
import { cursorLayer } from '../../lib/live-cursor.js';
import { fillColor } from '../../lib/theme.js';
import { useCursorMotion } from '../../lib/use-live-cursor.js';

const ARROW = 'M4.58658 2.63563C3.37327 2.20333 2.20235 3.37424 2.63466 4.58756L8.53138 21.1376C8.99857 22.4489 10.8328 22.5032 11.3768 21.2219L14.3108 14.3118L21.221 11.3778C22.5022 10.8338 22.4479 8.99955 21.1366 8.53236L4.58658 2.63563Z';
const SIZE = 20;
const RING = 40;
const styles = StyleSheet.create({
  arrow: { position: 'absolute' },
  layer: { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' },
  point: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  ring: { position: 'absolute', left: -RING / 2, top: -RING / 2, width: RING, height: RING },
});

interface LiveCursorProps {
  cursor: BrowserCursor;
  area: Size;
  size?: number;
  color?: string;
  edge?: string;
}

export function LiveCursor({ cursor, area, size = SIZE, color, edge }: LiveCursorProps): ReactNode {
  const palette = useKitPalette();
  const tip = { left: -size / 8, top: -size / 8 };
  const [ink, rim] = [color ?? palette.link, edge ?? palette.bg];
  const { x, y, ripple, reduced } = useCursorMotion(cursor);
  const { scale, ...layer } = cursorLayer(cursor, area);
  const place = { transform: [{ translateX: Animated.multiply(x, scale) }, { translateY: Animated.multiply(y, scale) }] };
  const grown = reduced ? 1 : ripple.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] });
  const ring = { opacity: ripple.interpolate({ inputRange: [0, 0.4, 1], outputRange: [1, 1, 0] }), transform: [{ scale: grown }] };
  return (
    <View aria-hidden style={StyleSheet.flatten([styles.layer, layer])}>
      <Animated.View style={[styles.point, place]}>
        <Animated.View style={[styles.ring, ring]}>
          <Svg width={RING} height={RING} viewBox="0 0 40 40">
            <Circle cx="20" cy="20" r="17" fill={fillColor(ink)} stroke={rim} strokeWidth="5" />
            <Circle cx="20" cy="20" r="17" fill="none" stroke={ink} strokeWidth="2" />
          </Svg>
        </Animated.View>
        <View style={[styles.arrow, tip]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Path d={ARROW} fill={ink} stroke={rim} strokeWidth="1.8" />
          </Svg>
        </View>
      </Animated.View>
    </View>
  );
}
