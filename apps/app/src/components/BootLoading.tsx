import { type ReactNode, useEffect } from 'react';
import { Animated, Easing } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { LOGO_ASPECT, MetroLogo } from './MetroLogo.js';
import { useLoadingVisible } from './Loading.js';
import { NATIVE_DRIVER } from '../lib/style.js';

const LOGO_WIDTH = 64;
const LOGO_SIZE = Math.round(LOGO_WIDTH / LOGO_ASPECT);
const HALF_MS = 700;
const opacity = new Animated.Value(1);
let subscribers = 0;

function step(toValue: number): Animated.CompositeAnimation {
  return Animated.timing(opacity, { toValue, duration: HALF_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE_DRIVER });
}

const loop = Animated.loop(Animated.sequence([step(0.35), step(1)]));

export function usePulse(): Animated.Value {
  useEffect(() => {
    subscribers += 1;
    if (subscribers === 1) loop.start();
    return () => {
      subscribers -= 1;
      if (subscribers === 0) {
        loop.stop();
        loop.reset();
      }
    };
  }, []);
  return opacity;
}

export function BootLoading(): ReactNode {
  const palette = useKitPalette();
  const visible = useLoadingVisible();
  const pulse = { opacity: usePulse() };
  if (!visible) return null;
  return (
    <Row justify="center" align="center" weight={1} padding={24}>
      <Animated.View accessibilityLabel="Loading Metro" style={pulse}>
        <MetroLogo size={LOGO_SIZE} color={palette.link} />
      </Animated.View>
    </Row>
  );
}
