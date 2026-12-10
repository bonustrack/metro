import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ChatModel, MODEL_MAX, ModelName, controlStyles, useModelRead } from './ModelName.js';
import { ModelPicker } from './ModelPicker.js';
import { modelAllowed, type ModelChoice } from '../../lib/chat-choice.js';
import { EFFORT_CHOICES, effortAllowed, effortItem, effortLabel, effortShort, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { useIsStacked } from '../../lib/media.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const EFFORT_PENDING = { full: 88, compact: 24 } as const;
const PENDING = { kind: 'pending' } as const;
const MODEL_SLOT = StyleSheet.flatten([controlStyles.control, { maxWidth: MODEL_MAX }]);
const EFFORT_SLOT = StyleSheet.flatten([controlStyles.control, NO_SHRINK]);

const styles = StyleSheet.create({ icon: { width: ICON_SIZE.sm, height: ICON_SIZE.sm } });

function EffortWordsPending(): ReactNode {
  const compact = useIsStacked();
  return <SkeletonText size="xs" width={compact ? EFFORT_PENDING.compact : EFFORT_PENDING.full} />;
}

function EffortPicker({ host, effort, onPick }: { host: string; effort: EffortChoice; onPick: (effort: EffortChoice) => void }): ReactNode {
  const palette = useKitPalette();
  const compact = useIsStacked();
  const read = useModelRead(host);
  const main = mainEffortOf(read.data);
  const waiting = effort === null && read.data === undefined && read.error === null;
  const lit = { backgroundColor: hoverColor(palette) };
  const items = EFFORT_CHOICES.map((choice) => ({ label: effortItem(choice, main), selected: choice === effort, onSelect: () => { onPick(choice); } }));
  return (
    <Dropdown label="Choose the effort" align="start" items={items} style={controlStyles.control} hoverStyle={lit}>
      <Icon name="gauge" size={ICON_SIZE.sm} color={palette.sub} />
      {waiting ? <EffortWordsPending /> : <Text size="xs" color="secondary">{compact ? effortShort(effort, main) : effortLabel(effort, main)}</Text>}
      <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />
    </Dropdown>
  );
}

function ControlsRow({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row align="center" justify="end" gap={2}>
      {children}
    </Row>
  );
}

function ControlsPlaceholder(): ReactNode {
  return (
    <Column style={SHRINK}>
      <Skeleton>
        <ControlsRow>
          <View style={MODEL_SLOT}>
            <ModelName view={PENDING} />
            <View style={styles.icon} />
          </View>
          <View style={EFFORT_SLOT}>
            <SkeletonBlock width={ICON_SIZE.sm} height={ICON_SIZE.sm} radius={ICON_SIZE.sm / 2} />
            <EffortWordsPending />
            <View style={styles.icon} />
          </View>
        </ControlsRow>
      </Skeleton>
    </Column>
  );
}

interface ChatControlsProps {
  host: string | null;
  status: ServerStatus | undefined;
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
  model: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  note?: string | null;
}

function ModelControl({ host, status, model, onModel }: { host: string; status: ServerStatus; model: ModelChoice; onModel: (pick: ModelChoice) => void }): ReactNode {
  if (status.state !== 'live') return null;
  return modelAllowed(status) ? <ModelPicker host={host} pick={model} onPick={onModel} /> : <ChatModel host={host} />;
}

export function ChatControls({ host, status, effort, onEffort, model, onModel, note = null }: ChatControlsProps): ReactNode {
  if (host === null) return null;
  if (status === undefined) return <ControlsPlaceholder />;
  return (
    <Column gap={4} style={SHRINK}>
      <ControlsRow>
        <ModelControl host={host} status={status} model={model} onModel={onModel} />
        {effortAllowed(status) ? <EffortPicker host={host} effort={effort} onPick={onEffort} /> : null}
      </ControlsRow>
      {note === null ? null : (
        <Row justify="end" padding={{ x: 10 }}>
          <Text size="2xs" color="secondary">{note}</Text>
        </Row>
      )}
    </Column>
  );
}
