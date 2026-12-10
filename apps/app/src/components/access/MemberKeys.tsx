import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { revokeMemberKey, type MemberKey } from '@metro-labs/client/api/access';
import type { Member } from '@metro-labs/client/api/organization';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { KeyItem, KeyItemSkeleton } from '../keys/KeyParts.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton } from '../ui/Skeleton.js';
import { refreshMemberKeys, useMemberKeysQuery } from '../../lib/access-queries.js';
import { queryError } from '../../lib/queries.js';
import { useNow } from '../../lib/use-now.js';

const KEYS_PENDING = [
  { title: 84, subtitle: 322 },
  { title: 116, subtitle: 290 },
] as const;

const memberName = (member: Member): string => member.name ?? member.email ?? member.userId;

function KeyRows({ member, onRevoke }: { member: Member; onRevoke: (key: MemberKey) => void }): ReactNode {
  const { data, error, refetch } = useMemberKeysQuery(member.membershipId);
  const now = useNow(30_000);
  if (data === undefined && error !== null) return <ErrorState title="Could not read the keys" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined)
    return (
      <Skeleton>
        <Column>
          {KEYS_PENDING.map((row) => <KeyItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} actions />)}
        </Column>
      </Skeleton>
    );
  if (data === null || data.length === 0) return <ModalText>{`${memberName(member)} has no keys of their own.`}</ModalText>;
  return (
    <Column>
      {data.map((item) => (
        <KeyItem key={item.id} item={item} now={now} actions={[{ label: 'Revoke', danger: true, onSelect: () => { onRevoke(item); } }]} />
      ))}
    </Column>
  );
}

export function MemberKeys({ member, onClose }: { member: Member; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const [revoking, setRevoking] = useState<MemberKey | null>(null);
  const name = memberName(member);
  const confirming = useConfirm(
    async () => {
      if (revoking === null) return;
      await revokeMemberKey(member.membershipId, revoking.id);
      await refreshMemberKeys(client, member.membershipId);
    },
    'Could not revoke the key.',
    () => { setRevoking(null); },
  );
  const revoke = (key: MemberKey): void => {
    setRevoking(key);
    confirming.show();
  };
  return (
    <>
      <Modal title={`Keys of ${name}`} open={!confirming.open} onClose={onClose}>
        <Column gap={20}>
          <ModalText>{`Keys ${name} made for their own tools, and apps they signed in to as themselves.`}</ModalText>
          <KeyRows member={member} onRevoke={revoke} />
          <Actions main={{ label: 'Done', onPress: onClose }} />
        </Column>
      </Modal>
      <ConfirmDialog confirming={confirming} title={`Revoke ${revoking?.label ?? 'this key'}?`} lines={[`Anything that uses this key loses ${name}'s access at once. This cannot be undone.`]} action="Revoke key" name={revoking?.label} />
    </>
  );
}
