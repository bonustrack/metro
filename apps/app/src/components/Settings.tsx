import { type ReactNode } from 'react';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Groups } from './ui/Group.js';
import { PageHeader } from './ui/PageHeader.js';
import { useIsNarrow } from '../lib/media.js';
import { useDocumentTitle } from '../lib/title.js';
import { AccountRows } from './AccountRows.js';
import { AccountSettings } from './AccountSettings.js';
import { DeleteAccount } from './DeleteAccount.js';
import { PhoneNotifications } from './PhoneNotifications.js';

export function Settings({ onLock }: { onLock: () => void }): ReactNode {
  const narrow = useIsNarrow();
  const title = narrow ? 'Account' : 'Settings';
  useDocumentTitle(title);
  return (
    <Groups>
      <PageHeader title={title} subtitle={activeAccount()?.user.email ?? undefined} />
      <AccountSettings />
      <PhoneNotifications />
      {narrow ? <AccountRows onLock={onLock} /> : null}
      <DeleteAccount onDeleted={onLock} />
    </Groups>
  );
}
