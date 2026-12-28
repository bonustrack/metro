import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { markMatches } from '../../lib/jump.js';

const INK = '#111111';

const styles = StyleSheet.create({ dark: { backgroundColor: '#fde047' }, light: { backgroundColor: '#FFF200' } });

export function Marked({ text, query }: { text: string; query: string }): ReactNode {
  const scheme = useKitScheme();
  return markMatches(text, query).map((part, at) => (
    part.match ? <Text key={at} size="md" color={INK} style={styles[scheme]}>{part.text}</Text> : part.text
  ));
}
