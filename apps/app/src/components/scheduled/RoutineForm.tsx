import { type ReactNode } from 'react';
import { ChoicePicker } from '@stage-labs/kit/react-native/choice-picker';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { nextRun } from '@metro-labs/core/routine';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { AgentChoice } from '../discussions/NewChat.js';
import { FormField } from '../FormField.js';
import { DAY_CHOICES, EVERY_CHOICES, ruleOfDraft, scheduleLine, type RoutineDraft } from '../../lib/metro-routines.js';
import { timeOf } from '../../lib/when-words.js';

const PROMPT = { minHeight: 140 } as const;
const MULTILINE = { multiline: true } as const;
const NUMBER = { keyboardType: 'number-pad', autoComplete: 'off' } as const;
const TIME = { autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off' } as const;

interface RoutineFormProps {
  draft: RoutineDraft;
  boxes: BoxServer[] | null;
  disabled: boolean;
  onChange: (draft: RoutineDraft) => void;
}

function Labelled({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="xs" color="secondary">
        {label}
      </Text>
      {children}
    </Column>
  );
}

function Agents({ draft, boxes, onChange }: Pick<RoutineFormProps, 'draft' | 'onChange'> & { boxes: BoxServer[] }): ReactNode {
  return (
    <Labelled label="Agent">
      <Row align="center" wrap gap={4}>
        {boxes.map((box) => (
          <AgentChoice key={box.id} box={box} picked={box.id === draft.agent} onPick={(agent) => { onChange({ ...draft, agent }); }} />
        ))}
      </Row>
    </Labelled>
  );
}

function When({ draft, disabled, onChange }: Omit<RoutineFormProps, 'boxes'>): ReactNode {
  const set = (change: Partial<RoutineDraft>): void => { onChange({ ...draft, ...change }); };
  return (
    <>
      <Labelled label="How often">
        <ChoicePicker
          variant="mutuallyExclusive"
          displayStyle="chips"
          options={EVERY_CHOICES}
          value={[draft.every]}
          disabled={disabled}
          accessibility={{ label: 'How often' }}
          onChange={(picked) => { set({ every: EVERY_CHOICES.find((choice) => choice.value === picked[0])?.value ?? draft.every }); }}
        />
      </Labelled>
      {draft.every === 'week' ? (
        <Labelled label="On">
          <ChoicePicker
            variant="multipleSelection"
            displayStyle="chips"
            options={DAY_CHOICES}
            value={draft.days.map(String)}
            disabled={disabled}
            accessibility={{ label: 'Days of the week' }}
            onChange={(picked) => { set({ days: picked.map(Number) }); }}
          />
        </Labelled>
      ) : null}
      {draft.every === 'month' ? <FormField label="Day of the month (1 to 28)" name="routine-day" value={draft.day} disabled={disabled} onChangeText={(day) => { set({ day }); }} inputProps={NUMBER} /> : null}
      {draft.every === 'hour' ? (
        <FormField label="Minute of the hour (0 to 59)" name="routine-minute" value={draft.minute} disabled={disabled} onChangeText={(minute) => { set({ minute }); }} inputProps={NUMBER} />
      ) : (
        <FormField label="Time" name="routine-time" value={draft.time} placeholder="09:00" disabled={disabled} onChangeText={(time) => { set({ time }); }} inputProps={TIME} />
      )}
    </>
  );
}

function Preview({ draft }: { draft: RoutineDraft }): ReactNode {
  const rule = ruleOfDraft(draft);
  if (typeof rule === 'string') return <Text size="xs" color="secondary">{`Times are in ${draft.zone.replace(/_/g, ' ')} time.`}</Text>;
  const next = nextRun(rule, Date.now());
  return <Text size="xs" color="secondary">{next === null ? scheduleLine(rule) : `${scheduleLine(rule)}. Next run ${timeOf(new Date(next).toISOString(), false)}.`}</Text>;
}

export function RoutineForm({ draft, boxes, disabled, onChange }: RoutineFormProps): ReactNode {
  return (
    <Column gap={16}>
      {boxes === null ? null : <Agents draft={draft} boxes={boxes} onChange={onChange} />}
      <FormField label="Name" name="routine-title" value={draft.title} placeholder="Morning summary" disabled={disabled} onChangeText={(title) => { onChange({ ...draft, title }); }} />
      <FormField
        label="What the agent does"
        name="routine-prompt"
        value={draft.prompt}
        placeholder="Write it like a message to the agent."
        disabled={disabled}
        onChangeText={(prompt) => { onChange({ ...draft, prompt }); }}
        style={PROMPT}
        inputProps={MULTILINE}
      />
      <When draft={draft} disabled={disabled} onChange={onChange} />
      <Preview draft={draft} />
    </Column>
  );
}
