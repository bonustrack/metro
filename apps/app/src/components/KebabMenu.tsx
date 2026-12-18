import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from './Icon.js';
import { Dropdown, type MenuItem } from './Dropdown.js';
import { roundFrame, roundHover } from './ui/RoundButton.js';
import { GHOST_ICON_SIZE, ICON_SIZE } from './ui/sizes.js';

export function KebabMenu({ items, label, ghost = false }: { items: MenuItem[]; label: string; ghost?: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Dropdown items={items} label={label} style={roundFrame(palette, ghost)} hoverStyle={roundHover(palette, ghost)}>
      {(lit) => <Icon name="dotsVertical" size={ghost ? GHOST_ICON_SIZE : ICON_SIZE.md} color={ghost && !lit ? palette.sub : palette.link} />}
    </Dropdown>
  );
}
