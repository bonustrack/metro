import { type ReactNode, useState } from 'react';
import { Pressable } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { allSides } from './edges.js';
import { LogBlock } from './LogBlock.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';

function DisclosureFrame({ children }: { children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column radius={8} border={allSides(palette.border)} padding={{ x: 10, y: 6 }} gap={8}>
      {children}
    </Column>
  );
}

export function Disclosure({ summary, body, danger = false }: { summary: string; body: string; danger?: boolean }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureFrame>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setOpen((v) => !v);
        }}
      >
        <Text size="md" color={danger ? 'danger' : 'secondary'} numberOfLines={open ? undefined : 1}>
          {`${open ? '▾' : '▸'} ${summary}`}
        </Text>
      </Pressable>
      {open ? <LogBlock text={body} maxHeight={320} /> : null}
    </DisclosureFrame>
  );
}

export function DisclosureSkeleton({ width }: { width: SkeletonWidth }): ReactNode {
  return (
    <DisclosureFrame>
      <SkeletonText size="md" width={width} />
    </DisclosureFrame>
  );
}
