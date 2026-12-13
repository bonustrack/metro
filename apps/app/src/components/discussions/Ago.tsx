import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import { useAgo } from '../../lib/ago.js';

export function Ago({ at }: { at: number }): ReactNode {
  return <Text size="3xs" color="secondary">{useAgo(at)}</Text>;
}
