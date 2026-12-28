import { useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { Gesture, PointerType, type ComposedGesture } from 'react-native-gesture-handler';
import { swipeStep } from './chat-gallery.js';
import { doubleTapped, dragged, glided, isZoomed, outside, pinched, settled, UNZOOMED, type Point, type Size, type Zoom } from './image-zoom.js';
import { logError } from './log.js';
import { useStable } from './use-stable.js';
import { useWheelZoom } from './wheel-zoom.js';

const SPRING = { damping: 26, stiffness: 240, overshootClamping: true, useNativeDriver: false };
const TAP_SLOP = 12;
const DOUBLE_TAP_MS = 250;

interface ZoomOptions {
  shown: Size;
  screen: Size;
  onClose: () => void;
  onStep: (delta: number) => void;
}

export interface ImageZoom {
  gesture: ComposedGesture;
  transform: ({ translateX: Animated.Value } | { translateY: Animated.Value } | { scale: Animated.Value })[];
}

interface ZoomValues {
  values: { scale: Animated.Value; x: Animated.Value; y: Animated.Value };
  zoom: { current: Zoom };
  place: (next: Zoom) => void;
  hold: () => Zoom;
  settle: (next: Zoom) => void;
}

function useZoomValues(): ZoomValues {
  const reduced = useRef(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then((less) => { reduced.current = less; })
      .catch(logError('reduced motion'));
  }, []);
  return useMemo(() => {
    const values = { scale: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0) };
    const zoom = { current: UNZOOMED };
    const place = (next: Zoom): void => {
      zoom.current = next;
      values.scale.setValue(next.scale);
      values.x.setValue(next.x);
      values.y.setValue(next.y);
    };
    const hold = (): Zoom => {
      const now = { ...zoom.current };
      values.scale.stopAnimation((value) => { now.scale = value; });
      values.x.stopAnimation((value) => { now.x = value; });
      values.y.stopAnimation((value) => { now.y = value; });
      zoom.current = now;
      return now;
    };
    const settle = (next: Zoom): void => {
      if (reduced.current) {
        place(next);
        return;
      }
      zoom.current = next;
      Animated.parallel([
        Animated.spring(values.scale, { ...SPRING, toValue: next.scale }),
        Animated.spring(values.x, { ...SPRING, toValue: next.x }),
        Animated.spring(values.y, { ...SPRING, toValue: next.y }),
      ]).start();
    };
    return { values, zoom, place, hold, settle };
  }, []);
}

export function useImageZoom({ shown, screen, onClose, onStep }: ZoomOptions): ImageZoom {
  const { values, zoom, place, hold, settle } = useZoomValues();
  const close = useStable(onClose);
  const step = useStable(onStep);
  const sizes = useStable(() => ({ shown, screen }));
  useEffect(() => {
    place(UNZOOMED);
  }, [place, screen.width, screen.height]);
  useWheelZoom((factor, { x, y }) => {
    const at = { x: x - screen.width / 2, y: y - screen.height / 2 };
    place(settled(pinched(hold(), factor, at, at), shown, screen, at));
  });
  const gesture = useMemo(() => {
    const hand = { from: UNZOOMED, start: { x: 0, y: 0 }, last: { x: 0, y: 0 }, pinching: false, moves: false };
    const fromMiddle = (x: number, y: number): Point => ({ x: x - sizes().screen.width / 2, y: y - sizes().screen.height / 2 });
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(({ focalX, focalY }) => {
        hand.pinching = true;
        hand.from = hold();
        hand.start = fromMiddle(focalX, focalY);
        hand.last = hand.start;
      })
      .onUpdate(({ scale, focalX, focalY, numberOfPointers }) => {
        if (numberOfPointers < 2) return;
        hand.last = fromMiddle(focalX, focalY);
        place(pinched(hand.from, scale, hand.start, hand.last));
      })
      .onEnd(() => {
        hand.pinching = false;
        settle(settled(zoom.current, sizes().shown, sizes().screen, hand.last));
      });
    const drag = Gesture.Pan()
      .runOnJS(true)
      .maxPointers(1)
      .onStart(() => {
        hand.moves = !hand.pinching && isZoomed(zoom.current);
        if (hand.moves) hand.from = hold();
      })
      .onUpdate(({ translationX, translationY }) => {
        if (hand.moves && !hand.pinching) place(dragged(hand.from, { x: translationX, y: translationY }, sizes().shown, sizes().screen));
      })
      .onEnd(({ translationX, translationY, velocityX, velocityY }, success) => {
        if (hand.pinching) return;
        if (hand.moves) {
          const next = success ? glided(zoom.current, { x: velocityX, y: velocityY }) : zoom.current;
          settle(settled(next, sizes().shown, sizes().screen));
          return;
        }
        const delta = success && !isZoomed(zoom.current) ? swipeStep(translationX, translationY) : 0;
        if (delta !== 0) step(delta);
      });
    const twice = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .maxDelay(DOUBLE_TAP_MS)
      .onEnd(({ x, y }, success) => {
        if (success) settle(doubleTapped(hold(), fromMiddle(x, y), sizes().shown, sizes().screen));
      });
    const once = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(TAP_SLOP)
      .onEnd(({ x, y, pointerType }, success) => {
        if (success && pointerType !== PointerType.MOUSE && !isZoomed(zoom.current) && !outside(fromMiddle(x, y), zoom.current, sizes().shown)) close();
      });
    const beside = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(TAP_SLOP)
      .onEnd(({ x, y }, success) => {
        if (success && outside(fromMiddle(x, y), zoom.current, sizes().shown)) close();
      });
    return Gesture.Race(Gesture.Simultaneous(pinch, drag), Gesture.Simultaneous(beside, Gesture.Exclusive(twice, once)));
  }, [zoom, place, hold, settle, close, step, sizes]);
  const transform = useMemo(() => [{ translateX: values.x }, { translateY: values.y }, { scale: values.scale }], [values]);
  return { gesture, transform };
}
