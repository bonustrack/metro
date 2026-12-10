import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { ChatModel, ChoicePlaceholder } from './ModelName.js';
import { ModelPicker } from './ModelPicker.js';
import { choiceMode, type ChoiceMode, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import type { EffortChoice } from '../../lib/chat-effort.js';
import { SHRINK } from '../../lib/style.js';

interface ChoiceProps {
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
  model: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  scope?: ChoiceScope;
}

interface ChatControlsProps extends ChoiceProps {
  host: string | null;
  status: ServerStatus | undefined;
  note?: string | null;
}

function Control({ host, mode, effort, onEffort, model, onModel, scope = 'chat' }: ChoiceProps & { host: string; mode: Exclude<ChoiceMode, 'none'> }): ReactNode {
  if (mode === 'pending') return <ChoicePlaceholder />;
  if (mode === 'name') return <ChatModel host={host} />;
  return <ModelPicker host={host} mode={mode} scope={scope} pick={model} onModel={onModel} effort={effort} onEffort={onEffort} />;
}

export function ChatControls({ host, status, note = null, ...choice }: ChatControlsProps): ReactNode {
  const mode = choiceMode(status);
  if (host === null || mode === 'none') return null;
  return (
    <Column gap={4} style={SHRINK}>
      <Row align="center" justify="end">
        <Control host={host} mode={mode} {...choice} />
      </Row>
      {note === null ? null : (
        <Row justify="end" padding={{ x: 10 }}>
          <Text size="2xs" color="secondary">{note}</Text>
        </Row>
      )}
    </Column>
  );
}
