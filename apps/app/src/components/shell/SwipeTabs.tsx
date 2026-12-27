import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Keyboard, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FOOTER_HEIGHT } from './PhoneFooter.js';
import { Beside } from '../../lib/beside.js';
import { typing } from '../../lib/list-keys.js';
import { logError } from '../../lib/log.js';
import { useSwipesTabs } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { PHONE_TAB_TARGETS, type PhoneTab } from '../../lib/shell-sections.js';
import { NATIVE_DRIVER, SWIPED, WEB, webOnly } from '../../lib/style.js';
import { SWIPE_START, SWIPE_UP_DOWN } from '../../lib/swipe-back.js';
import { SWIPE_EDGE, pageShift, swipedTab, swipeFollows, tabToward } from '../../lib/swipe-tabs.js';

const SPRING = { damping: 22, stiffness: 240, overshootClamping: true, useNativeDriver: NATIVE_DRIVER };

const styles = StyleSheet.create({ fill: { flex: 1 }, beside: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' } });

const CLIPPED = StyleSheet.flatten([styles.fill, WEB ? webOnly({ overflowX: 'clip' }) : { overflow: 'hidden' as const }]);

const inField = (): boolean => (WEB ? typing(document.activeElement) : Keyboard.isVisible());

function NextPage({ x, from, children }: { x: Animated.Value; from: number; children: ReactNode }): ReactNode {
  const { bottom } = useSafeAreaInsets();
  const place = useMemo(() => [styles.fill, { transform: [{ translateX: Animated.add(x, from) }] }], [x, from]);
  return (
    <View aria-hidden pointerEvents="none" style={[styles.beside, webOnly({ position: 'fixed', bottom: FOOTER_HEIGHT + bottom })]}>
      <Animated.View style={place}>
        <Beside.Provider value>{children}</Beside.Provider>
      </Animated.View>
    </View>
  );
}

interface SwipeTabsProps {
  tab: PhoneTab;
  off?: boolean;
  beside: (tab: PhoneTab) => ReactNode;
  children: ReactNode;
}

export function SwipeTabs({ tab, off = false, beside, children }: SwipeTabsProps): ReactNode {
  const { width } = useWindowDimensions();
  const on = useSwipesTabs() && !off;
  const x = useRef(new Animated.Value(0)).current;
  const reduced = useRef(false);
  const [next, setNext] = useState<PhoneTab | null>(null);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then((less) => { reduced.current = less; })
      .catch(logError('reduced motion'));
  }, []);
  const gesture = useMemo(() => {
    const finger = { downAt: 0, follows: false, leaves: false };
    const settle = (to: number, velocity: number, then: () => void): void => {
      if (reduced.current) {
        x.setValue(to);
        then();
        return;
      }
      Animated.spring(x, { ...SPRING, toValue: to, velocity }).start(({ finished }) => {
        if (finished) then();
      });
    };
    return Gesture.Pan()
      .enabled(on)
      .runOnJS(true)
      .maxPointers(1)
      .hitSlop({ horizontal: -SWIPE_EDGE })
      .activeOffsetX([-SWIPE_START, SWIPE_START])
      .failOffsetY([-SWIPE_UP_DOWN, SWIPE_UP_DOWN])
      .onBegin(() => {
        finger.downAt = Date.now();
      })
      .onStart(() => {
        finger.follows = !finger.leaves && swipeFollows(Date.now() - finger.downAt, inField());
      })
      .onUpdate(({ translationX }) => {
        if (!finger.follows) return;
        x.setValue(pageShift(tab, translationX));
        setNext(tabToward(tab, translationX));
      })
      .onEnd(({ translationX, velocityX }, ended) => {
        if (!finger.follows) return;
        finger.follows = false;
        const to = ended ? swipedTab(tab, translationX, velocityX, width) : null;
        if (to === null) {
          settle(0, 0, () => { setNext(null); });
          return;
        }
        finger.leaves = true;
        settle(translationX < 0 ? -width : width, velocityX, () => { go(PHONE_TAB_TARGETS[to]); });
      });
  }, [x, tab, width, on]);
  useEffect(() => () => {
    x.setValue(0);
    setNext(null);
  }, [x, gesture]);
  const place = useMemo(() => [styles.fill, on ? SWIPED : null, { transform: [{ translateX: x }] }], [x, on]);
  return (
    <GestureDetector gesture={gesture} touchAction="auto" userSelect="auto">
      <View style={CLIPPED}>
        <Animated.View style={place}>{children}</Animated.View>
        {next === null ? null : <NextPage x={x} from={next === tabToward(tab, -1) ? width : -width}>{beside(next)}</NextPage>}
      </View>
    </GestureDetector>
  );
}
