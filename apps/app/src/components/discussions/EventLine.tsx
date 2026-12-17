import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { AgentAvatar } from '../AgentAvatar.js';
import { AVATAR_SIZE } from '../ui/sizes.js';

interface EventLineProps {
  seed: string;
  picture: string | null;
  name: string;
  time: string;
  words: string;
  children?: ReactNode;
}

export function EventLine({ seed, picture, name, time, words, children }: EventLineProps): ReactNode {
  return (
    <Row align="start" gap={10} accessible accessibilityLabel={`${name} ${words}`}>
      <AgentAvatar seed={seed} src={picture} size={AVATAR_SIZE.row} />
      <Column weight={1} minWidth={0} gap={2}>
        <Row align="center" gap={8}>
          <Text size="sm" fontWeight="semibold" numberOfLines={1}>{name}</Text>
          <Text size="3xs" color="secondary">{time}</Text>
        </Row>
        {children ?? <Text size="lg" color="secondary">{words}</Text>}
      </Column>
    </Row>
  );
}
