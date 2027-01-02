import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Image } from '@stage-labs/kit/react-native/image';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { usePulse } from '../BootLoading.js';
import { NATIVE_DRIVER } from '../../lib/style.js';
import { shapeColor } from '../../lib/theme.js';

const FADE_MS = 180;

export const layerStyles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
});

function PulseTile(): ReactNode {
  const palette = useKitPalette();
  const opacity = usePulse();
  return <Animated.View style={[layerStyles.fill, { backgroundColor: shapeColor(palette), opacity }]} />;
}

export function ImageWait({ preview }: { preview: string | undefined }): ReactNode {
  return (
    <View style={layerStyles.fill} aria-hidden>
      {preview === undefined ? <PulseTile /> : <Image url={preview} fit="cover" style={layerStyles.fill} />}
    </View>
  );
}

interface FadeInProps {
  shown: boolean;
  onShown: () => void;
  children: ReactNode;
}

export function FadeIn({ shown, onShown, children }: FadeInProps): ReactNode {
  const opacity = useRef(new Animated.Value(0)).current;
  const done = useRef(onShown);
  done.current = onShown;
  useEffect(() => {
    if (!shown) return undefined;
    const fade = Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: NATIVE_DRIVER });
    fade.start(({ finished }) => { if (finished) done.current(); });
    return () => { fade.stop(); };
  }, [shown, opacity]);
  return <Animated.View style={[layerStyles.fill, { opacity }]}>{children}</Animated.View>;
}
