import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { accountItems } from '../AccountMenu.js';
import { AgentAvatar } from '../AgentAvatar.js';
import { Dropdown } from '../Dropdown.js';
import { useOrganizationMenu } from '../OrganizationSwitcher.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { useHasOwnAccess } from '../../lib/access-queries.js';

const styles = StyleSheet.create({
  account: { padding: 4, borderRadius: 12 },
});

const noop = (): void => undefined;

export function faceOf(): { seed: string; src: string | null } {
  const user = activeAccount()?.user;
  return { seed: user?.id ?? 'account', src: user?.picture ?? null };
}

export function AccountSwitch({ onLock }: { onLock: () => void }): ReactNode {
  const scheme = useKitScheme();
  const menu = useOrganizationMenu(noop);
  const ownAccess = useHasOwnAccess();
  const { seed, src } = faceOf();
  return (
    <>
      <Dropdown items={accountItems(onLock, menu.items, scheme, ownAccess)} label="Account and organization" align="start" style={styles.account}>
        <AgentAvatar seed={seed} src={src} size={AVATAR_SIZE.pane} />
      </Dropdown>
      {menu.modal}
    </>
  );
}
