import { type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { Icon, type IconName } from '../Icon.js';
import { LOGO_ASPECT, MetroLogo } from '../MetroLogo.js';
import { RouteLink } from '../RouteLink.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { ghostColor, roundFrame, RoundLink } from '../ui/RoundButton.js';
import { LINE_ROW } from '../ui/LineRow.js';
import { CHAT_TOP_BAR, GHOST_ICON_SIZE, ICON_SIZE, PANE_AXIS } from '../ui/sizes.js';
import { AccountSwitch } from './OrgSwitch.js';
import { hideRailTip, sideTip, underTip } from './RailTip.js';
import { openJump } from '../../lib/jump-store.js';
import { toggleListPane } from '../../lib/list-pane-open.js';
import { isScheduled } from '../../lib/shell-sections.js';
import { useUnreadNews } from '../../lib/news.js';
import { belowBanner, screenLess, webOnly } from '../../lib/style.js';

const LOGO_MAX = 24;
const LOGO = LOGO_MAX / LOGO_ASPECT;
const BORDER = 1;
const MINI_WIDTH = 2 * PANE_AXIS + BORDER;
const TOP_GAP = 20;
const STICKY = webOnly({ position: 'sticky', top: belowBanner(), height: screenLess(), zIndex: 2 });

function OpenPane({ shown }: { shown: boolean }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = underTip('Open sidebar');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open sidebar"
      onPress={() => { hideRailTip(); toggleListPane(); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }}
      onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}
      style={roundFrame(palette, true)}>
      {shown || hovered ? <Icon name="sidebarLeft" size={GHOST_ICON_SIZE} color={ghostColor(palette, hovered)} /> : <MetroLogo size={LOGO} color={palette.link} />}
    </Pressable>
  );
}

function HomeLogo(): ReactNode {
  const palette = useKitPalette();
  return (
    <RouteLink to={routeHash({ kind: 'chat-home' })} label="Chats" style={roundFrame(palette, true)}>
      <MetroLogo size={LOGO} color={palette.link} />
    </RouteLink>
  );
}

function NavCell({ children }: { children: ReactNode }): ReactNode {
  return <Column height={LINE_ROW} justify="center" align="center">{children}</Column>;
}

function MiniLink({ label, icon, to, selected }: { label: string; icon: IconName; to: string; selected: boolean }): ReactNode {
  return <RoundLink to={to} label={label} icon={icon} size={ICON_SIZE.md} selected={selected} tip={sideTip(label)} />;
}

function MiniSearch(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = sideTip('Search');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search"
      onPress={() => { hideRailTip(); openJump(); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }}
      onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}
      style={roundFrame(palette, true)}>
      <Icon name="search" size={ICON_SIZE.md} color={ghostColor(palette, hovered)} />
    </Pressable>
  );
}

export function MiniPane({ selection, board = false, onLock }: { selection: Selection; board?: boolean; onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  const [over, strip] = useHover();
  const changes = useUnreadNews();
  return (
    <Column width={MINI_WIDTH} border={{ right: side(palette.border) }} background={palette.bg} style={STICKY} onPointerEnter={strip.onHoverIn} onPointerLeave={strip.onHoverOut}>
      <Column height={CHAT_TOP_BAR} justify="center" align="center" border={{ bottom: side(palette.border) }}>
        {board ? <HomeLogo /> : <OpenPane shown={over} />}
      </Column>
      <Column weight={1} minHeight={0} align="center" padding={{ top: TOP_GAP }}>
        <NavCell>
          <MiniLink label="New chat" icon="compose" to={routeHash({ kind: board ? 'chat-new' : 'chat-home' })} selected={selection.kind === 'chat-new' || (selection.kind === 'chat-home' && !board)} />
        </NavCell>
        <NavCell>
          <MiniSearch />
        </NavCell>
        <NavCell>
          <MiniLink label="Scheduled" icon="clock" to={routeHash({ kind: 'org-scheduled' })} selected={isScheduled(selection)} />
        </NavCell>
      </Column>
      {changes > 0 ? (
        <NavCell>
          <MiniLink label="What's new" icon="sparkles" to={routeHash({ kind: 'whats-new' })} selected={false} />
        </NavCell>
      ) : null}
      <Column height={CHAT_TOP_BAR} justify="center" align="center" border={{ top: side(palette.border) }}>
        <AccountSwitch onLock={onLock} compact />
      </Column>
    </Column>
  );
}
