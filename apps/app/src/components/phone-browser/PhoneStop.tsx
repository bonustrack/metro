import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { roundFrame } from '../ui/RoundButton.js';
import { closePhoneBrowser } from '../../lib/phone-browser.js';

const SQUARE = 12;

const styles = StyleSheet.create({ square: { width: SQUARE, height: SQUARE, borderRadius: 2 } });

export function PhoneStop(): ReactNode {
  const palette = useKitPalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Stop the phone browser" hitSlop={4} onPress={closePhoneBrowser} style={roundFrame(palette)}>
      <View style={StyleSheet.flatten([styles.square, { backgroundColor: palette.link }])} />
    </Pressable>
  );
}
