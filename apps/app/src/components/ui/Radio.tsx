import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';

const RADIO = 22;
const DOT = 10;
const styles = StyleSheet.create({
  radio: { width: RADIO, height: RADIO, borderRadius: RADIO / 2, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
});

export function Radio({ on }: { on: boolean }): ReactNode {
  const palette = useKitPalette();
  const ring = StyleSheet.flatten([styles.radio, { borderColor: on ? palette.link : palette.sub }]);
  return <View style={ring}>{on ? <View style={StyleSheet.flatten([styles.dot, { backgroundColor: palette.link }])} /> : null}</View>;
}
