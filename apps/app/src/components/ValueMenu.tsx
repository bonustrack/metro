import { type ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown, type MenuItem } from './Dropdown.js';
import { Icon } from './Icon.js';
import { SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { ICON_SIZE } from './ui/sizes.js';

const TRIGGER = { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 6, marginRight: -6, borderRadius: 8 } as const;

function Caret(): ReactNode {
  const palette = useKitPalette();
  return <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />;
}

export function ValueMenu({ items, label, value }: { items: MenuItem[]; label: string; value: string }): ReactNode {
  const palette = useKitPalette();
  const hover = { backgroundColor: palette.inputBg };
  return (
    <Dropdown items={items} label={label} style={TRIGGER} hoverStyle={hover}>
      <Text size="md">{value}</Text>
      <Caret />
    </Dropdown>
  );
}

export function ValueMenuSkeleton({ width }: { width: SkeletonWidth }): ReactNode {
  return (
    <View style={TRIGGER}>
      <SkeletonText size="md" width={width} />
      <Caret />
    </View>
  );
}
