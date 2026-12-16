import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { accountItems } from '../AccountMenu.js';
import { AgentAvatar } from '../AgentAvatar.js';
import { Dropdown } from '../Dropdown.js';
import { useOrganizationMenu } from '../OrganizationSwitcher.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { useHasOwnAccess } from '../../lib/access-queries.js';

export const ACCOUNT_COMPACT_PAD = 4;

const styles = StyleSheet.create({
  account: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  avatar: { top: 2 },
  compact: { padding: ACCOUNT_COMPACT_PAD, borderRadius: 12 },
});

const noop = (): void => undefined;

function Names({ name, organization }: { name: string; organization: string }): ReactNode {
  return (
    <Column weight={1} minWidth={0}>
      <Text size="md" numberOfLines={1}>
        {name}
      </Text>
      <Text size="xs" color="secondary" numberOfLines={1}>
        {organization}
      </Text>
    </Column>
  );
}

function faceOf(): { seed: string; src: string | null; name: string } {
  const user = activeAccount()?.user;
  return { seed: user?.id ?? 'account', src: user?.picture ?? null, name: user?.name ?? user?.email ?? 'Account' };
}

export function AccountSwitch({ onLock, compact = false }: { onLock: () => void; compact?: boolean }): ReactNode {
  const scheme = useKitScheme();
  const menu = useOrganizationMenu(noop);
  const ownAccess = useHasOwnAccess();
  const { seed, src, name } = faceOf();
  return (
    <>
      <Dropdown items={accountItems(onLock, menu.items, scheme, ownAccess)} label="Account and organization" align="start" matchWidth={!compact} style={compact ? styles.compact : styles.account}>
        <View style={styles.avatar}>
          <AgentAvatar seed={seed} src={src} size={AVATAR_SIZE.pane} />
        </View>
        {compact ? null : <Names name={name} organization={menu.name} />}
      </Dropdown>
      {menu.modal}
    </>
  );
}
