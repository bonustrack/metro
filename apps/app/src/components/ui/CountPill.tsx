import { type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';

const SIZE = 18;
const MOST = 99;

const countWords = (count: number): string => (count > MOST ? `${String(MOST)}+` : String(count));

export function CountPill({ count, soft = false }: { count: number; soft?: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row minWidth={SIZE} height={SIZE} padding={{ x: 4 }} align="center" justify="center" radius="full" background={soft ? palette.border : palette.link}>
      <Text fontWeight="semibold" color={soft ? palette.sub : palette.bg} size="3xs">{countWords(count)}</Text>
    </Row>
  );
}
