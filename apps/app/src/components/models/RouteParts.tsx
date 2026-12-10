import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { IconCheckmark1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCheckmark1';
import { Row } from '@stage-labs/kit/react-native/row';
import { Glyph } from '@stage-labs/kit/react-native/glyph';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { agentSeed, type Server, serverLabel } from '@metro-labs/client/api/servers';
import { AgentAvatar } from '../AgentAvatar.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';

const STACK = 28;
const OVERLAP = -8;
const SHOWN = 5;

const styles = StyleSheet.create({
  ring: { borderRadius: 999, borderWidth: 2 },
});

function StackSlot({ at, filled = false, children }: { at: number; filled?: boolean; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const slot = StyleSheet.flatten([styles.ring, { borderColor: palette.bg, marginLeft: at === 0 ? 0 : OVERLAP }, filled ? { backgroundColor: palette.bg } : null]);
  return <View style={slot}>{children}</View>;
}

export function AvatarStack({ servers }: { servers: Server[] }): ReactNode {
  return (
    <Row align="center">
      {servers.slice(0, SHOWN).map((server, at) => (
        <StackSlot key={server.id} at={at}>
          <AgentAvatar seed={agentSeed(server)} src={server.avatar} size={STACK} />
        </StackSlot>
      ))}
    </Row>
  );
}

export function AvatarStackSkeleton({ count }: { count: number }): ReactNode {
  return (
    <Row align="center">
      {Array.from({ length: Math.min(count, SHOWN) }, (_, at) => (
        <StackSlot key={at} at={at} filled>
          <SkeletonBlock width={STACK} height={STACK} radius={STACK / 2} />
        </StackSlot>
      ))}
    </Row>
  );
}

export const serverNames = (servers: Server[]): string[] => servers.map(serverLabel);

export function Check(): ReactNode {
  const palette = useKitPalette();
  return <Glyph icon={IconCheckmark1} size={ICON_SIZE.md} color={palette.link} />;
}
