import { type ReactNode } from 'react';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import { schemeSwitch } from './AccountMenu.js';
import { type MenuItem } from './Dropdown.js';
import { Icon, type IconName } from './Icon.js';
import { useOrganizationMenu } from './OrganizationSwitcher.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { ICON_SIZE } from './ui/sizes.js';
import { useHasOwnAccess } from '../lib/access-queries.js';
import { toggleScheme } from '../lib/scheme-store.js';

const noop = (): void => undefined;

function RowIcon({ name }: { name: IconName }): ReactNode {
  return <Icon name={name} size={ICON_SIZE.md} color={useKitPalette().link} />;
}

function OrganizationRow({ item }: { item: MenuItem }): ReactNode {
  return (
    <Item title={item.label} chevron={false} onPress={item.onSelect}
      leading={item.icon === undefined ? item.leading : <RowIcon name={item.icon} />}
      trailing={item.selected === true ? <RowIcon name="check" /> : undefined} />
  );
}

export function AccountRows({ onLock }: { onLock: () => void }): ReactNode {
  const organizations = useOrganizationMenu(noop);
  const scheme = schemeSwitch(useKitScheme());
  const ownAccess = useHasOwnAccess();
  return (
    <>
      <Group label="Organizations">
        {organizations.items.map((item) => <OrganizationRow key={item.label} item={item} />)}
      </Group>
      <Group label="More">
        {ownAccess ? <Item title="Your access" leading={<RowIcon name="key" />} href={routeHash({ kind: 'access' })} /> : null}
        <Item title={scheme.label} leading={<RowIcon name={scheme.icon} />} chevron={false} onPress={toggleScheme} />
        <Item title="Log out" danger leading={<RowIcon name="logout" />} chevron={false} onPress={onLock} />
      </Group>
      {organizations.modal}
    </>
  );
}
