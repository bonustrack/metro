import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon, type IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { CountPill } from '../ui/CountPill.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { faceOf } from './OrgSwitch.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { PHONE_TAB_TARGETS, type PhoneTab } from '../../lib/shell-sections.js';
import { useUnreadChats } from '../../lib/shown-chats.js';
import { useUnreadNews } from '../../lib/news.js';
import { webOnly } from '../../lib/style.js';

export const FOOTER_HEIGHT = 60;
const PICTURE = 26;

const styles = StyleSheet.create({
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 31, height: 28, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -3, right: -3 },
});

const AT_BOTTOM = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });

const stay = (event: { preventDefault: () => void }): void => {
  event.preventDefault();
};

function Tab({ label, to, active, children }: { label: string; to: Selection; active: boolean; children: ReactNode }): ReactNode {
  const open = active && to.kind !== 'chat-new';
  return <RouteLink to={routeHash(to)} label={label} selected={active} style={styles.tab} onPress={open ? stay : undefined}>{children}</RouteLink>;
}

function TabIcon({ icon, active, count = 0 }: { icon: IconName; active: boolean; count?: number }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  return (
    <View style={styles.icon} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <Icon name={icon} size={ICON_SIZE.lg} color={active || hovered ? palette.link : palette.text} />
      {count > 0 ? <View style={styles.badge}><CountPill count={count} /></View> : null}
    </View>
  );
}

export function PhoneFooter({ tab }: { tab: PhoneTab }): ReactNode {
  const palette = useKitPalette();
  const { bottom } = useSafeAreaInsets();
  const unread = useUnreadChats();
  const changes = useUnreadNews();
  const board = useBoardShown();
  const { seed, src } = faceOf();
  return (
    <Row height={FOOTER_HEIGHT + bottom} padding={{ bottom }} surface="toolbar" border={{ top: side(palette.border) }} style={AT_BOTTOM}>
      <Tab label={board ? 'Board' : 'Chats'} to={tab === 'chats' ? { kind: 'chat-new' } : PHONE_TAB_TARGETS.chats} active={tab === 'chats'}>
        <TabIcon icon={board ? 'board' : 'chat'} active={tab === 'chats'} count={unread} />
      </Tab>
      <Tab label="Agents" to={PHONE_TAB_TARGETS.agents} active={tab === 'agents'}>
        <TabIcon icon="users" active={tab === 'agents'} />
      </Tab>
      <Tab label="Settings" to={PHONE_TAB_TARGETS.settings} active={tab === 'settings'}>
        <TabIcon icon="cog" active={tab === 'settings'} count={changes} />
      </Tab>
      <Tab label="Account" to={PHONE_TAB_TARGETS.account} active={tab === 'account'}>
        <AgentAvatar seed={seed} src={src} size={PICTURE} />
      </Tab>
    </Row>
  );
}
