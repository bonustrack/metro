import type { ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { phoneWords, type PhoneMood } from '../../lib/phone-state.js';
import { SHRINK } from '../../lib/style.js';

export function PhoneStatus({ mood, step }: { mood: PhoneMood; step: string }): ReactNode {
  const { link, success, danger, sub } = useKitPalette();
  const color = { agent: success, person: link, waiting: danger, connecting: sub, ended: sub }[mood];
  return (
    <Row align="center" gap={6} weight={1} minWidth={0} accessibilityLiveRegion="polite">
      <Column width={8} height={8} radius="full" background={color} />
      <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{phoneWords(mood, step)}</Text>
    </Row>
  );
}
