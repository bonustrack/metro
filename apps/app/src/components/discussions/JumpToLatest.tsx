import { type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { useAwayFromBottom, useScrollToBottom } from '../../lib/chat-scroll.js';

const SIZE = 36;
const ARROW = 18;
const GAP = 10;

const styles = StyleSheet.create({
  jump: { position: 'absolute', alignSelf: 'center', top: -(SIZE + GAP), zIndex: 3, width: SIZE, height: SIZE, borderRadius: SIZE / 2, alignItems: 'center', justifyContent: 'center' },
});

export function JumpToLatest(): ReactNode {
  const away = useAwayFromBottom();
  const toBottom = useScrollToBottom();
  const palette = useKitPalette();
  if (!away) return null;
  const frame = StyleSheet.flatten([styles.jump, { backgroundColor: palette.border }]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Scroll to the latest message" onPress={toBottom} style={frame}>
      <Icon name="arrowDown" size={ARROW} color={palette.link} />
    </Pressable>
  );
}
