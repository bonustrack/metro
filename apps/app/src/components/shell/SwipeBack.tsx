import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { SWIPE_START, SWIPE_UP_DOWN, swipeLeaves } from '../../lib/swipe-back.js';

const SLIDE_MS = 180;

const styles = StyleSheet.create({ fill: { flex: 1 } });

export function SwipeBack({ page, off = false, onBack, children }: { page: string; off?: boolean; onBack: () => void; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(0)).current;
  const latest = useRef({ onBack, width });
  latest.current = { onBack, width };
  useEffect(() => {
    x.setValue(0);
  }, [x, page]);
  const gesture = useMemo(() => {
    const slide = (to: number, then?: () => void): void => {
      Animated.timing(x, { toValue: to, duration: SLIDE_MS, useNativeDriver: true }).start(({ finished }) => {
        if (finished) then?.();
      });
    };
    return Gesture.Pan()
      .enabled(!off)
      .runOnJS(true)
      .activeOffsetX(SWIPE_START)
      .failOffsetY([-SWIPE_UP_DOWN, SWIPE_UP_DOWN])
      .onUpdate((event) => {
        x.setValue(Math.max(0, event.translationX));
      })
      .onEnd((event) => {
        const now = latest.current;
        if (swipeLeaves(event.translationX, event.velocityX, now.width)) slide(now.width, now.onBack);
        else slide(0);
      })
      .onFinalize((_event, ended) => {
        if (!ended) slide(0);
      });
  }, [x, off]);
  const frame = useMemo(() => [styles.fill, { backgroundColor: palette.bg, transform: [{ translateX: x }] }], [palette.bg, x]);
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={frame}>{children}</Animated.View>
    </GestureDetector>
  );
}
