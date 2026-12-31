import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { ghostColor } from '../ui/RoundButton.js';
import { GHOST_ICON_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { useIsNarrow } from '../../lib/media.js';

export function ShellIcon({ name, lit }: { name: IconName; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  if (useIsNarrow()) return <Icon name={name} size={ICON_SIZE.lg} color={lit ? palette.link : palette.text} />;
  return <Icon name={name} size={GHOST_ICON_SIZE} color={ghostColor(palette, lit)} />;
}
