import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { FormField } from './FormField.js';
import { ClaudeConnect } from './ClaudeConnect.js';
import { CodexConnect } from './CodexConnect.js';
import { GeminiConnect } from './GeminiConnect.js';
import { OpenRouterConnect } from './OpenRouterConnect.js';
import { ProviderChoices, ProviderChoicesSkeleton } from './ProviderChoices.js';
import { TextLink } from './TextLink.js';
import { Actions } from './ui/Actions.js';
import { ErrorState } from './ui/ErrorState.js';
import { FocusFrame, FocusIntro, FocusIntroSkeleton, type FocusStep } from './ui/FocusFrame.js';
import { Rows } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { Skeleton } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { ANTHROPIC_KEYS_URL, OPENROUTER_KEYS_URL, PROVIDERS, ROUTEWAY_KEYS_URL, usesKey, type ConnectionRow, type Provider } from '@metro-labs/client/api/model';
import { addOrgModel, updateOrgModel } from '@metro-labs/client/api/org-models';
import { connectionPatch, type KeyDraft } from './model-view.js';
import { providerInfo, providerLabel } from '@metro-labs/client/api/providers';
import { queryError } from '../lib/queries.js';
import { afterModelChange, useOrgModelsQuery } from '../lib/model-queries.js';
import { signInTitle } from '../lib/model-words.js';
import { go } from '../lib/nav.js';
import { GROW } from '../lib/style.js';

const ZDR_NOTE = 'Only OpenRouter providers that keep no prompts. A model with no such provider stops answering.';
const MEMBER_NOTE = 'Only an admin of the organization can change the accounts.';
const ADD_TITLE = 'Add a model account';
const ACCOUNT_TITLE = 'Model account';
const INTRO_PENDING = { title: 160, text: 260 };
const STEPS: FocusStep[] = [
  { id: 'provider', label: 'Provider' },
  { id: 'connect', label: 'Connect' },
];

function KeyHelp({ provider }: { provider: Provider }): ReactNode {
  if (provider === 'openrouter') return <TextLink size="xs" url={OPENROUTER_KEYS_URL}>Get a key from OpenRouter</TextLink>;
  if (provider === 'anthropic') return <TextLink size="xs" url={ANTHROPIC_KEYS_URL}>Get a key from the Anthropic Console</TextLink>;
  if (provider === 'routeway') return <TextLink size="xs" url={ROUTEWAY_KEYS_URL}>Get a key from Routeway</TextLink>;
  return null;
}

function useSaveDraft(provider: Provider, row: ConnectionRow | null, onDone: () => void): { busy: boolean; error: string | null; save: (draft: KeyDraft) => void } {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (draft: KeyDraft): void => {
    setBusy(true);
    setError(null);
    const label = draft.label.trim() === '' ? providerLabel(provider) : draft.label.trim();
    const job = row === null
      ? addOrgModel({ provider, label, apiKey: draft.key, ...(provider === 'bedrock' ? { region: draft.region.trim() } : {}) })
      : updateOrgModel(row.id, connectionPatch(provider, draft, row));
    job
      .then(() => afterModelChange(client))
      .then(onDone)
      .catch((err: unknown) => { setError(queryError(err, 'Could not save.')); })
      .finally(() => { setBusy(false); });
  };
  return { busy, error, save };
}

interface FieldsProps {
  provider: Provider;
  stored: boolean;
  withKey: boolean;
  draft: KeyDraft;
  setDraft: (next: (d: KeyDraft) => KeyDraft) => void;
}

function KeyFields({ provider, stored, withKey, draft, setDraft }: FieldsProps): ReactNode {
  return (
    <>
      <FormField label="Name" name="label" value={draft.label} placeholder={providerLabel(provider)} onChangeText={(label) => { setDraft((d) => ({ ...d, label })); }} style={GROW} />
      {withKey ? (
        <FormField label="API key" name="api-key" variant="obscured" value={draft.key} placeholder={stored ? 'Stored for the organization. Paste a new key to replace it.' : 'Paste the key'} onChangeText={(key) => { setDraft((d) => ({ ...d, key })); }} style={GROW} inputProps={{ autoComplete: 'off' }} />
      ) : null}
      {provider === 'bedrock' ? <FormField label="Region" name="region" value={draft.region} placeholder="eu-central-1" onChangeText={(region) => { setDraft((d) => ({ ...d, region })); }} style={GROW} /> : null}
      {withKey ? <KeyHelp provider={provider} /> : null}
    </>
  );
}

const draftOf = (row: ConnectionRow | null): KeyDraft => ({ label: row?.label ?? '', key: '', region: row?.region ?? '' });
const keyStored = (row: ConnectionRow | null): boolean => row !== null && !row.signedOut;

function ConnectionForm({ provider, row, withKey, onDone }: { provider: Provider; row: ConnectionRow | null; withKey: boolean; onDone: () => void }): ReactNode {
  const [draft, setDraft] = useState<KeyDraft>(() => draftOf(row));
  const { busy, error, save } = useSaveDraft(provider, row, onDone);
  const missingKey = row === null && withKey && draft.key.trim() === '';
  return (
    <Column gap={16}>
      <KeyFields provider={provider} stored={keyStored(row)} withKey={withKey} draft={draft} setDraft={setDraft} />
      <Actions error={error} main={{ label: busy ? 'Saving…' : 'Save', busy, disabled: missingKey, onPress: () => { save(draft); } }} />
    </Column>
  );
}

function ZdrSwitch({ row }: { row: ConnectionRow }): ReactNode {
  const client = useQueryClient();
  const [on, setOn] = useState(row.zdr);
  const [error, setError] = useState<string | null>(null);
  const change = (zdr: boolean): void => {
    setError(null);
    setOn(zdr);
    updateOrgModel(row.id, { zdr })
      .then(() => afterModelChange(client))
      .catch((err: unknown) => {
        setOn(!zdr);
        setError(queryError(err, 'Could not change zero data retention.'));
      });
  };
  return (
    <Rows>
      <Item title="Zero data retention" subtitle={error ?? ZDR_NOTE} subtitleTone={error === null ? 'secondary' : 'danger'} trailing={<CheckBox displayStyle="switch" name="Zero data retention" value={on} onChange={change} />} />
    </Rows>
  );
}

interface BodyProps {
  provider: Provider;
  row: ConnectionRow | null;
  onDone: () => void;
}

function AccountBody({ provider, row, onDone }: BodyProps): ReactNode {
  return (
    <Column gap={32}>
      {row === null ? null : <ConnectionForm provider={provider} row={row} withKey={false} onDone={onDone} />}
      {provider === 'codex' ? <CodexConnect codex={row} onDone={onDone} /> : <GeminiConnect gemini={row} onDone={onDone} />}
    </Column>
  );
}

function Body({ provider, row, onDone }: BodyProps): ReactNode {
  if (provider === 'codex' || provider === 'gemini') return <AccountBody provider={provider} row={row} onDone={onDone} />;
  if (provider === 'anthropic' && row?.subscription === true)
    return (
      <Column gap={32}>
        <ConnectionForm provider={provider} row={row} withKey={false} onDone={onDone} />
        <ClaudeConnect connection={row} onDone={onDone} />
      </Column>
    );
  const form = <ConnectionForm provider={provider} row={row} withKey={usesKey(provider)} onDone={onDone} />;
  if (provider === 'anthropic' && row === null) return <ClaudeConnect connection={null} onDone={onDone}>{form}</ClaudeConnect>;
  if (provider !== 'openrouter') return form;
  return (
    <Column gap={32}>
      {row === null ? null : <ZdrSwitch row={row} />}
      <OpenRouterConnect connection={row} onDone={onDone}>{form}</OpenRouterConnect>
    </Column>
  );
}

const knownProvider = (raw: string | undefined): Provider | null => PROVIDERS.find((p) => p.id === raw)?.id ?? null;

interface GateProps {
  title: string;
  onClose: () => void;
  pending: ReactNode;
  children: ReactNode;
}

function Gate({ title, onClose, pending, children }: GateProps): ReactNode {
  const { data, error, refetch } = useOrgModelsQuery();
  if (data !== undefined && data.admin) return children;
  if (data === undefined && error === null) return pending;
  return (
    <FocusFrame title={title} onClose={onClose}>
      {error === null ? (
        <StateBlock icon="processor" title="Admins only" text={MEMBER_NOTE} action={{ label: 'Back to Models', onPress: onClose }} />
      ) : (
        <ErrorState title="Could not load the models" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />
      )}
    </FocusFrame>
  );
}

function ProviderIntro(): ReactNode {
  return <FocusIntro title="Where do the models come from?" text="Pick a provider. Every agent of the organization can use the account." />;
}

function ConnectIntro({ provider }: { provider: Provider }): ReactNode {
  return <FocusIntro title={providerLabel(provider)} text={providerInfo(provider)?.blurb} />;
}

function AddStep({ provider, onDone }: { provider: Provider | null; onDone: () => void }): ReactNode {
  if (provider === null)
    return (
      <>
        <ProviderIntro />
        <ProviderChoices />
      </>
    );
  return (
    <>
      <ConnectIntro provider={provider} />
      <Body provider={provider} row={null} onDone={onDone} />
    </>
  );
}

function AddPending({ provider }: { provider: Provider | null }): ReactNode {
  if (provider !== null) return <ConnectIntro provider={provider} />;
  return (
    <>
      <ProviderIntro />
      <ProviderChoicesSkeleton />
    </>
  );
}

export function AddModelAccountPage({ provider: raw }: { provider?: string }): ReactNode {
  const provider = knownProvider(raw);
  const close = (): void => {
    go({ kind: 'org-models' });
  };
  const frame = (body: ReactNode): ReactNode => (
    <FocusFrame title={ADD_TITLE} onClose={close} steps={STEPS} step={provider === null ? 'provider' : 'connect'} onStep={() => { go({ kind: 'org-model-add' }); }}>
      {body}
    </FocusFrame>
  );
  return (
    <Gate title={ADD_TITLE} onClose={close} pending={frame(<AddPending provider={provider} />)}>
      {frame(<AddStep provider={provider} onDone={close} />)}
    </Gate>
  );
}

function SignInPending({ onClose }: { onClose: () => void }): ReactNode {
  return (
    <FocusFrame title={ACCOUNT_TITLE} onClose={onClose}>
      <Skeleton>
        <FocusIntroSkeleton title={INTRO_PENDING.title} text={INTRO_PENDING.text} />
      </Skeleton>
    </FocusFrame>
  );
}

function SignIn({ id, onClose }: { id: string; onClose: () => void }): ReactNode {
  const { data } = useOrgModelsQuery();
  const connection = data?.connections.find((c) => c.id === id);
  if (connection === undefined)
    return (
      <FocusFrame title={ACCOUNT_TITLE} onClose={onClose}>
        <StateBlock icon="processor" title="This account is gone" text="It is not in this organization any more." action={{ label: 'Back to Models', onPress: () => { go({ kind: 'org-models' }); } }} />
      </FocusFrame>
    );
  const sign = signInTitle(connection);
  return (
    <FocusFrame title={connection.label === '' ? providerLabel(connection.provider) : connection.label} onClose={onClose}>
      <FocusIntro title={sign.title} text={sign.subtitle} />
      <Body key={connection.id} provider={connection.provider} row={connection} onDone={onClose} />
    </FocusFrame>
  );
}

export function ModelSignInPage({ id }: { id: string }): ReactNode {
  const close = (): void => {
    go({ kind: 'org-model', id });
  };
  return (
    <Gate title={ACCOUNT_TITLE} onClose={close} pending={<SignInPending onClose={close} />}>
      <SignIn id={id} onClose={close} />
    </Gate>
  );
}
