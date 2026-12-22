import { type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { ChatModel, ChoicePlaceholder, type ModelSource } from './ModelName.js';
import { ModelPicker } from './ModelPicker.js';
import { choiceMode, type ChoiceMode, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import type { EffortChoice } from '../../lib/chat-effort.js';
import type { ChatRuntime } from '../../lib/chat-last-model.js';
import { SHRINK } from '../../lib/style.js';

interface ChoiceProps {
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
  model: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  pending?: boolean;
  from?: ChatRuntime | null;
  scope?: ChoiceScope;
}

interface ChatControlsProps extends ChoiceProps {
  agent: string | null;
  host: string | null;
  status: ServerStatus | undefined;
}

function Control({ source, mode, effort, onEffort, model, onModel, pending = false, from = null, scope = 'chat' }: ChoiceProps & { source: ModelSource; mode: ChoiceMode }): ReactNode {
  if (mode === 'name') return <ChatModel source={source} />;
  return <ModelPicker source={source} mode={mode} scope={scope} pick={model} pending={pending} from={from} onModel={onModel} effort={effort} onEffort={onEffort} />;
}

export function ChatControls({ agent, host, status, ...choice }: ChatControlsProps): ReactNode {
  if (agent === null) return <ChoicePlaceholder />;
  return (
    <Row align="center" justify="end" style={SHRINK}>
      <Control source={{ agent, host }} mode={choiceMode(status)} {...choice} />
    </Row>
  );
}

export function RuntimeNote({ text }: { text: string }): ReactNode {
  return (
    <Row justify="end" padding={{ x: 8, top: 2 }}>
      <Text size="xs" color="secondary" textAlign="end" style={SHRINK}>{text}</Text>
    </Row>
  );
}
