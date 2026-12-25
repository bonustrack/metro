import { type ReactNode, useEffect, useState } from 'react';
import { Animated } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatActivity } from '@metro-labs/client/api/chats';
import { usePulse } from '../BootLoading.js';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { tookWords } from '../../lib/chat-words.js';

const DOT = 8;

export type Ended = 'done' | 'failed' | 'stopped' | 'asked';

const ENDED_ICON: Record<Ended, IconName> = { done: 'check', failed: 'exclamationCircle', stopped: 'close', asked: 'hand' };

export function EndedMark({ state }: { state: Ended }): ReactNode {
  const palette = useKitPalette();
  const color: Record<Ended, string> = { done: palette.success, failed: palette.danger, stopped: palette.danger, asked: palette.sub };
  return <Icon name={ENDED_ICON[state]} size={ICON_SIZE.sm} color={color[state]} />;
}
const TICK_MS = 1000;

function WorkingDot(): ReactNode {
  const palette = useKitPalette();
  const opacity = usePulse();
  const pulse = { opacity };
  return (
    <Animated.View accessibilityLabel="The agent is working" style={pulse}>
      <Column width={DOT} height={DOT} radius="full" background={palette.sub} />
    </Animated.View>
  );
}

function WorkingMark({ size }: { size: number }): ReactNode {
  return (
    <Column width={size} height={size} align="center" justify="center">
      <WorkingDot />
    </Column>
  );
}

export function ActivityDot({ activity }: { activity: ChatActivity }): ReactNode {
  const palette = useKitPalette();
  if (activity === 'working') return <WorkingDot />;
  if (activity === 'unread') return <Column accessibilityLabel="A new reply" width={DOT} height={DOT} radius="full" background={palette.link} />;
  return null;
}

function useElapsed(since: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return undefined;
    const timer = setInterval(() => { setNow(Date.now()); }, TICK_MS);
    return () => { clearInterval(timer); };
  }, [since]);
  return since === null ? null : Math.max(0, now - since);
}

export function ElapsedWords({ since }: { since: number }): ReactNode {
  const elapsed = useElapsed(since);
  return <Text size="3xs" color="secondary">{tookWords(elapsed ?? 0)}</Text>;
}

export function LiveMark({ since }: { since: number | null }): ReactNode {
  const elapsed = useElapsed(since);
  return (
    <Row align="center" gap={8}>
      <ActivityDot activity="working" />
      {elapsed === null ? null : <Text size="xs" color="secondary">{tookWords(elapsed)}</Text>}
    </Row>
  );
}

export function RunningFor({ since, size }: { since: number | null; size: number }): ReactNode {
  const elapsed = useElapsed(since);
  return (
    <Row align="center" gap={8}>
      {elapsed === null ? null : <Text size="xs" color="secondary">{tookWords(elapsed)}</Text>}
      <WorkingMark size={size} />
    </Row>
  );
}
