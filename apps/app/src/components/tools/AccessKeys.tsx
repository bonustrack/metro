import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { createAgentKey, GATEWAY_URL, KEY_SCOPES, MCP_URL, revokeAgentKey, setAgentKeyScopes, type AgentKey, type KeyScope } from '@metro-labs/client/api/agent-keys';
import { activeAccount } from '@metro-labs/client/auth/account';
import { CopyBlock } from '../CopyBlock.js';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { CreateKeyModal, KeyItem, KeyItemSkeleton, ScopePicker, ShownKey, type ShownSecret } from '../keys/KeyParts.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AGENT_KEY_WORDS } from '../../lib/key-words.js';
import { queryError } from '../../lib/queries.js';
import { refreshAgentKeys, useAgentKeysQuery } from '../../lib/remote-agents.js';
import { useNow } from '../../lib/use-now.js';

const NOTE = 'A key lets Claude Code, any MCP client or your own service use this agent\'s connectors, memory or models. Anyone with the key can use them, so keep it like a password.';
const KEYS_PENDING = [
  { title: 91, subtitle: 298 },
  { title: 104, subtitle: 328 },
] as const;

function KeyRow({ agent, item, admin, now }: { agent: string; item: AgentKey; admin: boolean; now: number }): ReactNode {
  const client = useQueryClient();
  const revoking = useConfirm(async () => {
    await revokeAgentKey(agent, item.id);
    await refreshAgentKeys(client, agent);
  }, 'Could not revoke the key.');
  const [changing, setChanging] = useState(false);
  return (
    <>
      <KeyItem item={item} now={now} actions={admin ? [{ label: 'Change access', onSelect: () => { setChanging(true); } }, { label: 'Revoke', icon: 'trash' as const, danger: true, onSelect: revoking.show }] : []} />
      <ConfirmDialog confirming={revoking} title={`Revoke ${item.label}?`} lines={['Anything that uses this key loses its access at once. This cannot be undone.']} action="Revoke key" />
      <ChangeScopes key={changing ? 'open' : 'closed'} agent={agent} item={item} open={changing} onClose={() => { setChanging(false); }} />
    </>
  );
}

function ChangeScopes({ agent, item, open, onClose }: { agent: string; item: AgentKey; open: boolean; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const [scopes, setScopes] = useState<KeyScope[]>(item.scopes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => {
    if (!busy) onClose();
  };
  const submit = (): void => {
    if (scopes.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setAgentKeyScopes(agent, item.id, scopes)
      .then(async () => {
        await refreshAgentKeys(client, agent);
        onClose();
      })
      .catch((err: unknown) => { setError(queryError(err, 'Could not change the key.')); })
      .finally(() => { setBusy(false); });
  };
  return (
    <Modal title={`What ${item.label} can use`} open={open} onClose={close}>
      <Column gap={20}>
        <ModalText>The change applies to the next request made with this key.</ModalText>
        <ScopePicker offered={KEY_SCOPES} value={scopes} onChange={setScopes} disabled={busy} words={AGENT_KEY_WORDS} />
        <Actions error={error} cancel={{ onPress: close, disabled: busy }} main={{ label: 'Save', busy, disabled: scopes.length === 0, onPress: submit }} />
      </Column>
    </Modal>
  );
}

function CreateKey({ agent, open, onClose, onCreated }: { agent: string; open: boolean; onClose: () => void; onCreated: (made: ShownSecret) => void }): ReactNode {
  const client = useQueryClient();
  const create = async (label: string, scopes: KeyScope[]): Promise<ShownSecret> => {
    const made = await createAgentKey(agent, label, scopes);
    await refreshAgentKeys(client, agent);
    return made;
  };
  return <CreateKeyModal open={open} offered={KEY_SCOPES} words={AGENT_KEY_WORDS} create={create} onClose={onClose} onCreated={onCreated} />;
}

function KeyList({ agent, admin, onCreate }: { agent: string; admin: boolean; onCreate: () => void }): ReactNode {
  const { data, error, refetch } = useAgentKeysQuery(agent);
  const now = useNow(30_000);
  if (data === undefined && error !== null) return <ErrorState title="Could not read the access keys" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined)
    return (
      <Skeleton>
        {KEYS_PENDING.map((row) => <KeyItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} actions={admin} />)}
      </Skeleton>
    );
  if (data.length === 0)
    return (
      <StateBlock icon="key" title="No access keys yet" text={admin ? 'Create a key, then add it to Claude Code or any MCP client.' : 'An admin of the organization creates the keys.'}
        action={admin ? { label: 'Create a key', primary: true, onPress: onCreate } : undefined} />
    );
  return data.map((item) => <KeyRow key={item.id} agent={agent} item={item} admin={admin} now={now} />);
}

function HowTo(): ReactNode {
  return (
    <>
      <Group label="Connectors and memory" note="For a key with Connectors or Memory. Send the key as a bearer token. Every connector call shows in Activity.">
        <Column gap={16} padding={{ y: 14 }}>
          <CopyBlock label="MCP server" value={MCP_URL} />
          <CopyBlock label="Header" value="Authorization: Bearer <key>" />
        </Column>
      </Group>
      <Group label="Gateway" note={'For a key with Gateway. It speaks the Anthropic Messages API: any Anthropic SDK works with this base URL. Model "metro" or "metro-workers".'}>
        <Column gap={16} padding={{ y: 14 }}>
          <CopyBlock label="Base URL" value={GATEWAY_URL} />
          <CopyBlock label="Header" value="x-api-key: <key>" />
        </Column>
      </Group>
    </>
  );
}

export function AccessKeys({ agent }: { agent: string }): ReactNode {
  const admin = activeAccount()?.role === 'admin';
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<ShownSecret | null>(null);
  const create = (): void => { setCreating(true); };
  return (
    <Groups>
      <Group label="Access keys" note={NOTE} action={admin ? <RoundButton label="Create a key" icon="plus" onPress={create} /> : undefined}>
        <KeyList agent={agent} admin={admin} onCreate={create} />
      </Group>
      <HowTo />
      <CreateKey key={creating ? 'open' : 'closed'} agent={agent} open={creating} onClose={() => { setCreating(false); }} onCreated={(next) => { setCreating(false); setMade(next); }} />
      <ShownKey made={made} words={AGENT_KEY_WORDS} onClose={() => { setMade(null); }} />
    </Groups>
  );
}
