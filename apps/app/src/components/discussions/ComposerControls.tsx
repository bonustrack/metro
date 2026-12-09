import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { SkeletonBlock, SkeletonLine } from '../ui/RowsSkeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ChatModel, LOGO, MODEL_PLACEHOLDER, controlStyles, useModelRead } from './ModelName.js';
import { ModelPicker } from './ModelPicker.js';
import { modelAllowed, type ModelChoice } from '../../lib/chat-choice.js';
import { EFFORT_CHOICES, effortAllowed, effortItem, effortLabel, effortShort, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { useIsStacked } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const EFFORT_PLACEHOLDER = 100;
const COMPACT_MODEL_PLACEHOLDER = 80;
const COMPACT_EFFORT_PLACEHOLDER = 32;

function EffortPicker({ host, effort, onPick }: { host: string; effort: EffortChoice; onPick: (effort: EffortChoice) => void }): ReactNode {
  const palette = useKitPalette();
  const compact = useIsStacked();
  const main = mainEffortOf(useModelRead(host).data);
  const lit = { backgroundColor: hoverColor(palette) };
  const items = EFFORT_CHOICES.map((choice) => ({ label: effortItem(choice, main), selected: choice === effort, onSelect: () => { onPick(choice); } }));
  return (
    <Dropdown label="Choose the effort" align="start" items={items} style={controlStyles.control} hoverStyle={lit}>
      <Icon name="gauge" size={ICON_SIZE.sm} color={palette.sub} />
      <Text size="xs" color="secondary">{compact ? effortShort(effort, main) : effortLabel(effort, main)}</Text>
      <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />
    </Dropdown>
  );
}

function ControlsPlaceholder(): ReactNode {
  const compact = useIsStacked();
  return (
    <Row align="center" gap={18} padding={{ x: 10 }} style={SHRINK}>
      <Row align="center" gap={8}>
        <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 2} />
        <SkeletonLine width={compact ? COMPACT_MODEL_PLACEHOLDER : MODEL_PLACEHOLDER} />
      </Row>
      <Row align="center" gap={8}>
        <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 2} />
        <SkeletonLine width={compact ? COMPACT_EFFORT_PLACEHOLDER : EFFORT_PLACEHOLDER} />
      </Row>
    </Row>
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
      <Row align="center" justify="end" gap={2}>
        <ModelControl host={host} status={status} model={model} onModel={onModel} />
        {effortAllowed(status) ? <EffortPicker host={host} effort={effort} onPick={onEffort} /> : null}
      </Row>
      {note === null ? null : (
        <Row justify="end" padding={{ x: 10 }}>
          <Text size="2xs" color="secondary">{note}</Text>
        </Row>
      )}
    </Column>
  );
}
