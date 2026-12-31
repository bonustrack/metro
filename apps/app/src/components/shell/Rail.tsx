import { type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import type { IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { side } from '../ui/edges.js';
import { AccountSwitch } from './OrgSwitch.js';
import { hideRailTip, sideTip } from './RailTip.js';
import { TabIcon } from './TabIcon.js';
import { useWaitingTotal } from '../../lib/agent-status.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { openJump } from '../../lib/jump-store.js';
import { toggleListPane, useListPaneOpen } from '../../lib/list-pane-open.js';
import { useUnreadNews } from '../../lib/news.js';
import { type RailTab, railTabOf } from '../../lib/shell-sections.js';
import { useUnreadChats } from '../../lib/shown-chats.js';
import { belowBanner, screenLess, webOnly } from '../../lib/style.js';

export const RAIL_WIDTH = 64;
const TOP = 12;
const GAP = 4;
const BOTTOM = 12;

const BUTTON = { height: 48, alignItems: 'center', justifyContent: 'center' } as const;
const STICKY = webOnly({ position: 'sticky', top: belowBanner(), height: screenLess(), zIndex: 3 });

function RailLink({ label, icon, to, active, count }: { label: string; icon: IconName; to: Selection; active: boolean; count: number }): ReactNode {
  const tip = sideTip(label);
  return (
    <RouteLink to={routeHash(to)} label={label} selected={active} style={BUTTON} onPress={hideRailTip} {...tip}>
      <TabIcon icon={icon} active={active} count={count} />
    </RouteLink>
  );
}

function RailButton({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }): ReactNode {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} style={BUTTON} onPress={() => { hideRailTip(); onPress(); }} {...sideTip(label)}>
      <TabIcon icon={icon} active={false} />
    </Pressable>
  );
}

function RailLinks({ tab }: { tab: RailTab }): ReactNode {
  const board = useBoardShown();
  const unread = useUnreadChats();
  const waiting = useWaitingTotal();
  const changes = useUnreadNews();
  return (
    <>
      <RailLink label={board ? 'Board' : 'Chats'} icon={board ? 'board' : 'chat'} to={{ kind: 'chat-home' }} active={tab === 'chats'} count={unread} />
      <RailButton label="Search" icon="search" onPress={openJump} />
      <RailLink label="Contacts" icon="users" to={{ kind: 'servers' }} active={tab === 'agents'} count={waiting} />
      <RailLink label="Settings" icon="cog" to={{ kind: 'machines' }} active={tab === 'settings'} count={changes} />
    </>
  );
}

function ListToggle(): ReactNode {
  const label = useListPaneOpen() ? 'Close sidebar' : 'Open sidebar';
  return <RailButton label={label} icon="sidebarLeft" onPress={toggleListPane} />;
}

export function Rail({ selection, bare, closes, onLock }: { selection: Selection; bare: boolean; closes: boolean; onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={RAIL_WIDTH} padding={{ top: TOP }} gap={GAP} surface="toolbar" border={{ right: side(palette.border) }} style={STICKY}>
      {bare ? null : <RailLinks tab={railTabOf(selection)} />}
      <Column weight={1} />
      {closes ? <ListToggle /> : null}
      <Column align="center" padding={{ bottom: BOTTOM }}>
        <AccountSwitch onLock={onLock} />
      </Column>
    </Column>
  );
}
