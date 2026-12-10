import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createMemberKey, offeredScopes, revokeOwnKey, type MemberKey, type OwnAccess } from '@metro-labs/client/api/access';
import type { KeyScope } from '@metro-labs/client/api/agent-keys';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { CreateKeyModal, KeyItem, KeyItemSkeleton, ShownKey, type ShownSecret } from '../keys/KeyParts.js';
import { Group } from '../ui/Group.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { refreshOwnAccess } from '../../lib/access-queries.js';
import { OWN_KEY_WORDS } from '../../lib/key-words.js';
import { useNow } from '../../lib/use-now.js';

const KEYS_NOTE = 'A key lets Claude Code, any MCP client or your own code act as you. Anyone with the key can use your access, so keep it like a password.';
const KEYS_PENDING = [
  { title: 84, subtitle: 322 },
  { title: 116, subtitle: 290 },
] as const;

const ignore = (): void => undefined;

function KeysGroup({ action, children }: { action: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Group label="Your keys" note={KEYS_NOTE} action={action}>
      {children}
    </Group>
  );
}

const NewKey = ({ disabled = false, onPress }: { disabled?: boolean; onPress: () => void }): ReactNode => <RoundButton label="New key" icon="plus" disabled={disabled} onPress={onPress} />;

export function OwnKeysSkeleton(): ReactNode {
  return (
    <KeysGroup action={<NewKey disabled onPress={ignore} />}>
      <Skeleton>
        {KEYS_PENDING.map((row) => <KeyItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} actions />)}
      </Skeleton>
    </KeysGroup>
  );
}

function OwnKeyRow({ item, now }: { item: MemberKey; now: number }): ReactNode {
  const client = useQueryClient();
  const revoking = useConfirm(async () => {
    await revokeOwnKey(item.id);
    await refreshOwnAccess(client);
  }, 'Could not revoke the key.');
  return (
    <>
      <KeyItem item={item} now={now} actions={[{ label: 'Revoke', danger: true, onSelect: revoking.show }]} />
      <ConfirmDialog confirming={revoking} title={`Revoke ${item.label}?`} lines={['Anything that uses this key loses your access at once. This cannot be undone.']} action="Revoke key" name={item.label} />
    </>
  );
}

export function OwnKeys({ access }: { access: OwnAccess }): ReactNode {
  const client = useQueryClient();
  const now = useNow(30_000);
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<ShownSecret | null>(null);
  const open = (): void => { setCreating(true); };
  const create = async (label: string, scopes: KeyScope[]): Promise<ShownSecret> => {
    const next = await createMemberKey(label, scopes);
    await refreshOwnAccess(client);
    return next;
  };
  return (
    <>
      <KeysGroup action={<NewKey onPress={open} />}>
        {access.keys.length === 0 ? (
          <StateBlock icon="key" title="No keys yet" text="Make a key, then add it to Claude Code or any MCP client." action={{ label: 'New key', primary: true, onPress: open }} />
        ) : (
          access.keys.map((item) => <OwnKeyRow key={item.id} item={item} now={now} />)
        )}
      </KeysGroup>
      <CreateKeyModal key={creating ? 'open' : 'closed'} title="New key" open={creating} offered={offeredScopes(access.gateway)} words={OWN_KEY_WORDS} create={create}
        onClose={() => { setCreating(false); }} onCreated={(next) => { setCreating(false); setMade(next); }} />
      <ShownKey made={made} words={OWN_KEY_WORDS} onClose={() => { setMade(null); }} />
    </>
  );
}
