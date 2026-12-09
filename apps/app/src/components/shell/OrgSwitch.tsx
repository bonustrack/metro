import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { accountItems } from '../AccountMenu.js';
import { AgentAvatar } from '../AgentAvatar.js';
import { Dropdown } from '../Dropdown.js';
import { useOrganizationMenu } from '../OrganizationSwitcher.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { useHasOwnAccess } from '../../lib/access-queries.js';
import { hoverColor } from '../../lib/theme.js';

const styles = StyleSheet.create({
  account: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
});

const noop = (): void => undefined;

export function AccountSwitch({ onLock }: { onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const menu = useOrganizationMenu(noop);
  const ownAccess = useHasOwnAccess();
  const user = activeAccount()?.user;
  const name = user?.name ?? user?.email ?? 'Account';
  const lit = { backgroundColor: hoverColor(palette) };
  return (
    <>
      <Dropdown items={accountItems(onLock, menu.items, scheme, ownAccess)} label="Account and organization" align="start" matchWidth style={styles.account} hoverStyle={lit}>
        <AgentAvatar seed={user?.id ?? 'account'} src={user?.picture ?? null} size={AVATAR_SIZE.pane} />
        <Column weight={1} minWidth={0}>
          <Text size="md" numberOfLines={1}>
            {name}
          </Text>
          <Text size="xs" color="secondary" numberOfLines={1}>
            {menu.name}
          </Text>
        </Column>
      </Dropdown>
      {menu.modal}
    </>
  );
}
