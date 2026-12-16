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
import { roundFrame, roundHover } from '../ui/RoundButton.js';
import { CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { AccountSwitch } from './OrgSwitch.js';
import { hideRailTip, sideTip } from './RailTip.js';
import { openJump } from '../../lib/jump-store.js';
import { toggleListPane } from '../../lib/list-pane-open.js';
import { webOnly } from '../../lib/style.js';

const LOGO_MAX = 24;
const LOGO = LOGO_MAX / LOGO_ASPECT;
const MINI_WIDTH = LOGO_MAX + 2 * PANE_GUTTER;
const TOP_GAP = 20;
const STICKY = webOnly({ position: 'sticky', top: 0, height: '100vh', zIndex: 2 });

const NEW_CHAT = routeHash({ kind: 'chat-new' });
const SCHEDULED = routeHash({ kind: 'org-scheduled' });

function OpenPane(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const frame = { ...roundFrame(palette, true), ...(hovered ? roundHover(palette, true) : null) };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Open sidebar" onPress={toggleListPane} {...hover} style={frame}>
      {hovered ? <Icon name="sidebarLeft" size={ICON_SIZE.md} color={palette.link} /> : <MetroLogo size={LOGO} color={palette.link} />}
    </Pressable>
  );
}

function MiniLink({ label, icon, to, selected }: { label: string; icon: IconName; to: string; selected: boolean }): ReactNode {
  const palette = useKitPalette();
  const lit = roundHover(palette, true);
  const frame = { ...roundFrame(palette, true), ...(selected ? lit : null) };
  return (
    <RouteLink to={to} label={label} style={frame} hoverStyle={lit} {...sideTip(label)} onPress={hideRailTip}>
      <Icon name={icon} size={ICON_SIZE.md} color={palette.link} />
    </RouteLink>
  );
}

function MiniSearch(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = sideTip('Search');
  const frame = { ...roundFrame(palette, true), ...(hovered ? roundHover(palette, true) : null) };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search"
      onPress={() => { hideRailTip(); openJump(); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }}
      onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}
      style={frame}>
      <Icon name="search" size={ICON_SIZE.md} color={palette.link} />
    </Pressable>
  );
}

export function MiniPane({ selection, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={MINI_WIDTH} align="center" border={{ right: side(palette.border) }} background={palette.bg} style={STICKY}>
      <Column width="100%" height={CHAT_TOP_BAR} align="center" justify="center" border={{ bottom: side(palette.border) }}>
        <OpenPane />
      </Column>
      <Column weight={1} minHeight={0} align="center" gap={4} padding={{ top: TOP_GAP }}>
        <MiniLink label="New chat" icon="compose" to={NEW_CHAT} selected={selection.kind === 'chat-new' || selection.kind === 'chat-home'} />
        <MiniSearch />
        <MiniLink label="Scheduled" icon="clock" to={SCHEDULED} selected={selection.kind === 'org-scheduled'} />
      </Column>
      <Column width="100%" height={CHAT_TOP_BAR} align="center" justify="center" border={{ top: side(palette.border) }}>
        <AccountSwitch onLock={onLock} compact />
      </Column>
    </Column>
  );
}
