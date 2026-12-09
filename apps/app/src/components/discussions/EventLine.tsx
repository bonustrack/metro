import { type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';

export function EventLine({ words }: { words: string }): ReactNode {
  return (
    <Row justify="center" padding={{ x: 12 }}>
      <Text size="xs" color="secondary" textAlign="center">{words}</Text>
    </Row>
  );
}
