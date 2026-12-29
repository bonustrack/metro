import { type ReactNode, useState } from 'react';
import { deleteAccount } from '@metro-labs/client/api/auth';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ConfirmModal } from './ConfirmModal.js';
import { useConfirm } from './DeleteMenu.js';
import { FormField } from './FormField.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';

const TITLE = 'Delete account';
const LINES = [
  'Your account, your keys and the private chats you shared with nobody are deleted at once. This cannot be undone.',
  'Chats you shared stay for the other people, without your name.',
];

export function DeleteAccount({ onDeleted }: { onDeleted: () => void }): ReactNode {
  const [typed, setTyped] = useState('');
  const confirming = useConfirm(() => deleteAccount(typed.trim()), 'Could not delete the account.', onDeleted);
  const account = activeAccount();
  if (account === null) return null;
  const word = account.user.email ?? 'delete';
  const show = (): void => {
    setTyped('');
    confirming.show();
  };
  return (
    <Group label={TITLE}>
      <Item title={TITLE} subtitle="Deletes your account and your private chats" danger chevron={false} onPress={show} />
      <ConfirmModal
        open={confirming.open}
        title={TITLE}
        lines={LINES}
        confirmLabel={TITLE}
        busy={confirming.busy}
        blocked={typed.trim().toLowerCase() !== word.toLowerCase()}
        error={confirming.error}
        onClose={confirming.close}
        onConfirm={confirming.confirm}
      >
        <FormField label={`Type ${word} to confirm`} name="delete-account" value={typed} disabled={confirming.busy} onChangeText={setTyped} inputProps={{ autoComplete: 'off', autoCapitalize: 'none' }} />
      </ConfirmModal>
    </Group>
  );
}
