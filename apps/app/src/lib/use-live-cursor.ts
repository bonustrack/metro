import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { BROWSER_CURSOR_MS, type BrowserCursor } from '@metro-labs/core/browser';
import { logError } from './log.js';
import { NATIVE_DRIVER } from './style.js';

const RIPPLE_MS = 450;
const TRAVEL = { duration: BROWSER_CURSOR_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER };
const RIPPLE = { toValue: 1, duration: RIPPLE_MS, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER };

export interface CursorMotion {
  x: Animated.Value;
  y: Animated.Value;
  ripple: Animated.Value;
  reduced: boolean;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(logError('reduced motion'));
  }, []);
  return reduced;
}

export function useCursorMotion(cursor: BrowserCursor): CursorMotion {
  const reduced = useReducedMotion();
  const last = useRef(cursor);
  const x = useRef(new Animated.Value(cursor.x)).current;
  const y = useRef(new Animated.Value(cursor.y)).current;
  const ripple = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const was = last.current;
    if (was === cursor) return;
    last.current = cursor;
    const steps: Animated.CompositeAnimation[] = [];
    if (was.x !== cursor.x || was.y !== cursor.y) {
      const duration = reduced ? 0 : TRAVEL.duration;
      steps.push(Animated.parallel([
        Animated.timing(x, { ...TRAVEL, duration, toValue: cursor.x }),
        Animated.timing(y, { ...TRAVEL, duration, toValue: cursor.y }),
      ]));
    }
    if (cursor.kind === 'click') steps.push(Animated.timing(ripple, { ...RIPPLE, toValue: 0, duration: 0 }), Animated.timing(ripple, RIPPLE));
    Animated.sequence(steps).start();
  }, [cursor, reduced, ripple, x, y]);
  return { x, y, ripple, reduced };
}
