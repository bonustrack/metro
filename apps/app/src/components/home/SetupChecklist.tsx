import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import type { Setup, SetupStep, StepId } from '../../lib/setup-steps.js';
import { go } from '../../lib/nav.js';
import { ICON_SIZE } from '../ui/sizes.js';

const MARK = 28;
const CHECK = ICON_SIZE.md;

const ACTION: Record<StepId, string> = {
  model: 'Choose a model',
  hello: 'New chat',
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 60, borderBottomWidth: 1 },
  open: { alignItems: 'flex-start', paddingTop: 18, paddingBottom: 22 },
  mark: { width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center' },
});

function StepMark({ step, index, open }: { step: SetupStep; index: number; open: boolean }): ReactNode {
  const palette = useKitPalette();
  if (step.done)
    return (
      <View style={styles.mark}>
        <Icon name="check" size={CHECK} color={palette.success} />
      </View>
    );
  const frame = StyleSheet.flatten([styles.mark, open ? { backgroundColor: palette.link } : { borderWidth: 1.5, borderColor: palette.border }]);
  return (
    <View style={frame}>
      <Text size="xs" fontWeight="semibold" color={open ? palette.bg : palette.sub}>
        {String(index + 1)}
      </Text>
    </View>
  );
}

function OpenStep({ step, index }: { step: SetupStep; index: number }): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, styles.open, { borderBottomColor: palette.border }]);
  return (
    <View style={frame}>
      <StepMark step={step} index={index} open />
      <Column weight={1} minWidth={0} gap={8}>
        <Text size="md">{step.title}</Text>
        <Text size="md" color={palette.text}>
          {step.hint}
        </Text>
        <Row margin={{ top: 8 }}>
          <Button size="md" color="primary" label={ACTION[step.id]} onPress={() => { go(step.target); }} />
        </Row>
      </Column>
    </View>
  );
}

function StepRow({ step, index }: { step: SetupStep; index: number }): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
  return (
    <View style={frame} accessibilityLabel={`${step.title}${step.done ? ', done' : ''}`}>
      <StepMark step={step} index={index} open={false} />
      <Column weight={1} minWidth={0} gap={2}>
        <Text size="md" color={palette.text}>
          {step.title}
        </Text>
        <Text size="xs" color="secondary" numberOfLines={2}>
          {step.hint}
        </Text>
      </Column>
    </View>
  );
}

export function SetupChecklist({ setup }: { setup: Setup | undefined }): ReactNode {
  if (setup === undefined || setup.open === null) return null;
  return (
    <Group label="Finish setting up" wide>
      {setup.steps.map((step, index) =>
        step === setup.open ? (
          <OpenStep key={step.id} step={step} index={index} />
        ) : (
          <StepRow key={step.id} step={step} index={index} />
        ),
      )}
    </Group>
  );
}
