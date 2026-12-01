import { type ReactNode, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import makeBlockie from 'ethereum-blockies-base64';
import { AvatarImage } from './ui/AvatarImage.js';

const styles = StyleSheet.create({ circle: { overflow: 'hidden' } });

export function AgentAvatar({ seed, src = null, size }: { seed: string; src?: string | null; size: number }): ReactNode {
  const fallback = useMemo(() => makeBlockie(seed), [seed]);
  const [broken, setBroken] = useState<string | null>(null);
  const circle = StyleSheet.flatten([styles.circle, { width: size, height: size, borderRadius: size / 2 }]);
  const shown = src === null || src.trim() === '' || src === broken ? fallback : src;
  return (
    <View style={circle}>
      <AvatarImage key={shown} src={shown} size={size} {...(shown === fallback ? {} : { onError: () => { setBroken(src); } })} />
    </View>
  );
}
