import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuItem, DropdownMenuSeparator, useDropdownMenuText } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';

const styles = StyleSheet.create({ caps: { letterSpacing: 1, textTransform: 'uppercase' } });

export function MenuCount({ count }: { count: number }): ReactNode {
  return count > 0 ? <Badge label={String(count)} color="secondary" variant="soft" /> : null;
}

export function MenuIcon({ name }: { name: IconName }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={name} size={DROPDOWN_MENU.icon} color={palette.link} />;
}

export function MenuHeading({ text }: { text: string }): ReactNode {
  return (
    <Column padding={{ x: DROPDOWN_MENU.itemPadX, top: DROPDOWN_MENU.itemPadY + 2, bottom: 2 }}>
      <Text size="2xs" color="secondary" style={styles.caps}>{text}</Text>
    </Column>
  );
}

export function ValueRow({ icon, label, value, count = 0, onPress }: { icon: IconName; label: string; value?: string; count?: number; onPress: () => void }): ReactNode {
  const text = useDropdownMenuText();
  const name = value === undefined ? label : `${label}: ${value}`;
  return (
    <DropdownMenuItem label={count > 0 ? `${name}, ${String(count)} selected` : name} icon={<MenuIcon name={icon} />} onPress={onPress}>
      <Row align="center" gap={DROPDOWN_MENU.itemGap}>
        <Text {...text} numberOfLines={1}>
          {label}{value === undefined ? null : <>: <Text {...text} color="secondary">{value}</Text></>}
        </Text>
        <MenuCount count={count} />
      </Row>
    </DropdownMenuItem>
  );
}

export function Back({ label = 'View', onPress }: { label?: string; onPress: () => void }): ReactNode {
  return (
    <>
      <DropdownMenuItem label={label} icon={<MenuIcon name="arrowLeft" />} onPress={onPress} />
      <DropdownMenuSeparator />
    </>
  );
}
