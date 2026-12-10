import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { Choice, ChoiceSkeleton } from './Choice.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { FormFieldSkeleton } from './FormField.js';
import { SaveField, useSave } from './SaveField.js';
import { Block, Control, ControlSkeleton, FactSkeleton } from './settings/rows.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group, Groups } from './ui/Group.js';
import { Skeleton, SkeletonText } from './ui/Skeleton.js';
import { Item } from './ui/Item.js';
import { queryError, useBoxQuery, useModeQuery } from '../lib/queries.js';
import { olderThan } from '@metro-labs/client/api/version';
import { routeHash } from '@metro-labs/client/route';
import {
  ELEVENLABS_KEYS_URL,
  ELEVENLABS_VOICES_URL,
  fetchVoice,
  providerName,
  saveVoice,
  VOICE_LANGUAGES,
  VOICE_SINCE,
  type VoicePatch,
  type VoiceSettings,
} from '@metro-labs/client/api/voice';
import { useDocumentTitle } from '../lib/title.js';
import { useChatApprovals } from '../lib/chat-approvals.js';
import { TextLink } from './TextLink.js';

const INTRO =
  'Call your agent from Stage and talk live, with voice by ElevenLabs. The call goes into the agent’s own conversation, on the model of the Gateway page, with all its tools, and it knows the chat you call from.';
const CALLERS = (chat: boolean): string =>
  chat ? 'It answers only people who can approve there.' : 'It answers only the people listed under Who can write there, never a chat open to anyone.';
const PORTS_NOTE = 'The server needs inbound UDP ports 40000 to 40100 open for the call audio.';
const KEY_NOTE = 'Give the key Speech to Text and Text to Speech access. Create one in ElevenLabs:';
const VOICE_NOTE = 'Empty means Sarah, the default. Paste any voice ID from the ElevenLabs library:';
const LANGUAGE_NOTE = 'The language you speak on calls. Detect lets ElevenLabs guess each time.';
const CALLS = 'Calls';
const VOICE = 'Voice';
const ANSWER = 'Answer calls';
const PROVIDER = 'Provider';
const LANGUAGE = 'Language';
const KEY_LABEL = 'API key';
const VOICE_LABEL = 'Voice ID';
const ON_OFF: { value: 'on' | 'off'; label: string }[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];
const ANSWER_NOTE_PENDING = 171;
const PROVIDER_PENDING = 82;
const KEY_TITLE_PENDING = 140;
const KEY_PENDING = 97;
const VOICE_ID_PENDING = 186;

type Set = (next: VoiceSettings) => void;

function useVoice(): { voice: VoiceSettings | undefined; error: Error | null; retry: () => unknown; set: Set } {
  const client = useQueryClient();
  const query = useBoxQuery('voice', fetchVoice);
  return {
    voice: query.data,
    error: query.error,
    retry: query.refetch,
    set: (next) => {
      client.setQueriesData({ predicate: (q) => q.queryKey.includes('voice') }, next);
    },
  };
}

function FieldTitle({ text }: { text: string }): ReactNode {
  return <Text size="md">{text}</Text>;
}

function FieldBlock({ title, note, href, children }: { title: ReactNode; note: string; href: string; children: ReactNode }): ReactNode {
  return (
    <Block>
      <Column gap={2}>
        {title}
        <Text size="xs" color="secondary">
          {note}
        </Text>
      </Column>
      <TextLink url={href}>{href.replace(/^https:\/\//, '')}</TextLink>
      {children}
    </Block>
  );
}

interface ChoiceSettingProps<T extends string> {
  title: string;
  note: string;
  value: T;
  options: { value: T; label: string }[];
  patch: (value: T) => VoicePatch;
  set: Set;
}

function ChoiceSetting<T extends string>({ title, note, value, options, patch, set }: ChoiceSettingProps<T>): ReactNode {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = (next: T): void => {
    setBusy(true);
    setError(null);
    saveVoice(patch(next))
      .then(set)
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not change it.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Control title={title} note={note} error={error}>
      <Choice label={title} value={value} options={options} disabled={busy} onChange={pick} />
    </Control>
  );
}

function AnswerCalls({ voice, set }: { voice: VoiceSettings; set: Set }): ReactNode {
  return (
    <ChoiceSetting
      title={ANSWER}
      note={voice.hasKey ? PORTS_NOTE : 'Add an API key below first.'}
      value={voice.enabled ? 'on' : 'off'}
      options={ON_OFF}
      patch={(value) => ({ enabled: value === 'on' })}
      set={set}
    />
  );
}

function VoiceLanguage({ voice, set }: { voice: VoiceSettings; set: Set }): ReactNode {
  return (
    <ChoiceSetting
      title={LANGUAGE}
      note={LANGUAGE_NOTE}
      value={voice.language === null || voice.language === '' ? voice.defaults.language : voice.language}
      options={VOICE_LANGUAGES}
      patch={(language) => ({ language })}
      set={set}
    />
  );
}

function saver(set: Set, after?: () => void): (patch: VoicePatch) => Promise<void> {
  return async (patch) => {
    set(await saveVoice(patch));
    after?.();
  };
}

function ApiKey({ voice, set }: { voice: VoiceSettings; set: Set }): ReactNode {
  const save = saver(set, () => {
    saving.setValue('');
  });
  const saving = useSave({ initial: '', valid: (v) => v !== '', run: (apiKey) => save({ apiKey }), failure: 'Could not save the key.' });
  return (
    <FieldBlock title={<FieldTitle text={`${providerName(voice.provider)} API key`} />} note={KEY_NOTE} href={ELEVENLABS_KEYS_URL}>
      <SaveField saving={saving} name="voice-api-key" label={KEY_LABEL} placeholder={voice.hasKey ? 'Saved. Paste a new key to replace it.' : 'Paste the key'} secret />
    </FieldBlock>
  );
}

function VoiceId({ voice, set }: { voice: VoiceSettings; set: Set }): ReactNode {
  const saving = useSave({ initial: voice.voiceId, valid: () => true, run: (voiceId) => saver(set)({ voiceId }), failure: 'Could not save the voice.' });
  return (
    <FieldBlock title={<FieldTitle text={VOICE} />} note={VOICE_NOTE} href={ELEVENLABS_VOICES_URL}>
      <SaveField saving={saving} name="voice-id" label={VOICE_LABEL} placeholder={voice.defaults.voiceId} />
    </FieldBlock>
  );
}

function VoiceSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Groups>
        <Group label={CALLS}>
          <ControlSkeleton title={ANSWER} note={ANSWER_NOTE_PENDING}>
            <ChoiceSkeleton options={ON_OFF} />
          </ControlSkeleton>
          <FactSkeleton label={PROVIDER} value={PROVIDER_PENDING} />
          <FieldBlock title={<SkeletonText size="md" width={KEY_TITLE_PENDING} />} note={KEY_NOTE} href={ELEVENLABS_KEYS_URL}>
            <FormFieldSkeleton label={KEY_LABEL} labelHidden value={KEY_PENDING} />
          </FieldBlock>
        </Group>
        <Group label={VOICE}>
          <FieldBlock title={<FieldTitle text={VOICE} />} note={VOICE_NOTE} href={ELEVENLABS_VOICES_URL}>
            <FormFieldSkeleton label={VOICE_LABEL} labelHidden value={VOICE_ID_PENDING} />
          </FieldBlock>
          <Control title={LANGUAGE} note={LANGUAGE_NOTE}>
            <ChoiceSkeleton options={VOICE_LANGUAGES} />
          </Control>
        </Group>
      </Groups>
    </Skeleton>
  );
}

function VoiceBody(): ReactNode {
  const { voice, error, retry, set } = useVoice();
  if (voice === undefined)
    return error === null ? <VoiceSkeleton /> : <ErrorState title="Could not read the voice settings" text={queryError(error, 'The agent did not answer.')} onRetry={retry} />;
  return (
    <>
      <Group label={CALLS}>
        <AnswerCalls voice={voice} set={set} />
        <Item title={PROVIDER} value={providerName(voice.provider)} />
        <ApiKey voice={voice} set={set} />
      </Group>
      <Group label={VOICE}>
        <VoiceId voice={voice} set={set} />
        {voice.language === null ? null : <VoiceLanguage voice={voice} set={set} />}
      </Group>
    </>
  );
}

function VoiceGate({ project }: { project: string }): ReactNode {
  const mode = useModeQuery();
  if (mode.data === undefined) return mode.error === null ? <VoiceSkeleton /> : <VoiceBody />;
  if (olderThan(mode.data.version, VOICE_SINCE))
    return <Item title={`Needs Metro ${VOICE_SINCE}`} subtitle="Update it first: open Settings, then Metro version under Server." href={routeHash({ kind: 'agent-settings', project })} />;
  return <VoiceBody />;
}

export function VoicePage({ project }: { project: string }): ReactNode {
  useDocumentTitle('Voice calls');
  const chat = useChatApprovals();
  return (
    <AgentDeepPage project={project} tab="chats" trail={[{ label: 'Voice calls' }]} title="Voice calls" lead={`${INTRO} ${CALLERS(chat)}`}>
      <VoiceGate project={project} />
    </AgentDeepPage>
  );
}
