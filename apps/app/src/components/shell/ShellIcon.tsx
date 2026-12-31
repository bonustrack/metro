import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useIsNarrow } from '../../lib/media.js';

export function ShellIcon({ name, lit }: { name: IconName; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  const idle = useIsNarrow() ? palette.text : palette.sub;
  return <Icon name={name} size={ICON_SIZE.lg} color={lit ? palette.link : idle} />;
}
