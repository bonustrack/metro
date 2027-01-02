import type { ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PhoneMood } from '../../lib/phone-state.js';

export function PhoneStatus({ mood, title, text }: { mood: PhoneMood; title: string; text: string }): ReactNode {
  const { link, success, danger, sub } = useKitPalette();
  const color = { agent: success, person: link, waiting: danger, connecting: sub, ended: sub }[mood];
  return (
    <Row align="center" gap={12} weight={1} minWidth={0} accessibilityLiveRegion="polite">
      <Column width={8} height={8} radius="full" background={color} />
      <Column weight={1} minWidth={0}>
        <Text size="sm" fontWeight="semibold" numberOfLines={1}>{title}</Text>
        <Text size="xs" color="secondary" numberOfLines={1}>{text}</Text>
      </Column>
    </Row>
  );
}
