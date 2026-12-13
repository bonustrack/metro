import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import makeBlockie from 'ethereum-blockies-base64';
import { AvatarImage } from './ui/AvatarImage.js';

const KEPT_MAX = 500;

const styles = StyleSheet.create({ circle: { overflow: 'hidden' } });

const made = new Map<string, string>();

function blockieOf(seed: string): string {
  const known = made.get(seed);
  if (known !== undefined) return known;
  if (made.size >= KEPT_MAX) made.clear();
  const drawn = makeBlockie(seed);
  made.set(seed, drawn);
  return drawn;
}

const pictured = (src: string | null, broken: string | null): src is string => src !== null && src.trim() !== '' && src !== broken;

export function AgentAvatar({ seed, src = null, size }: { seed: string; src?: string | null; size: number }): ReactNode {
  const [broken, setBroken] = useState<string | null>(null);
  const circle = StyleSheet.flatten([styles.circle, { width: size, height: size, borderRadius: size / 2 }]);
  const picture = pictured(src, broken);
  const shown = picture ? src : blockieOf(seed);
  return (
    <View style={circle}>
      <AvatarImage key={shown} src={shown} size={size} {...(picture ? { onError: () => { setBroken(src); } } : {})} />
    </View>
  );
}
