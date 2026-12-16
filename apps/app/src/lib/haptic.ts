import { Platform, Vibration } from 'react-native';

const TAP_MS = 10;

export function lightHaptic(): void {
  if (Platform.OS !== 'web') Vibration.vibrate(TAP_MS);
}
