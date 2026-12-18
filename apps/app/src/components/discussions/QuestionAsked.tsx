import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { answerTo, askedWords, type AskedPart } from '../../lib/chat-question.js';

const styles = StyleSheet.create({ mark: { paddingTop: 2 } });

export function QuestionAsked({ part, live, settled }: { part: AskedPart; live: boolean; settled: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={10}>
      {part.questions.map((one) => {
        const answer = answerTo(part.answers, one.question);
        return (
          <Row key={one.question} gap={10} align="start">
            <Column style={styles.mark}>
              <Icon name="question" size={ICON_SIZE.sm} color={palette.sub} />
            </Column>
            <Column weight={1} minWidth={0} gap={2}>
              <Text size="sm" color="secondary" selectable>{one.question}</Text>
              {answer === null ? null : <Text size="md" selectable>{answer}</Text>}
            </Column>
          </Row>
        );
      })}
      {part.answers === undefined ? <Text size="sm" color="secondary">{askedWords(part, live, settled)}</Text> : null}
    </Column>
  );
}
