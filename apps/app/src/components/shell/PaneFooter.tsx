import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { roundFrame, roundHover } from '../ui/RoundButton.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { AccountSwitch } from './OrgSwitch.js';
import { hideRailTip, topTip } from './RailTip.js';
import { useIsNarrow } from '../../lib/media.js';
import { settingsHome } from '../../lib/shell-sections.js';

const ACCOUNT_PAD = 8;

function SettingsLink({ active }: { active: boolean }): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const lit = roundHover(palette);
  const frame = StyleSheet.flatten([roundFrame(palette), active ? lit : null]);
  return (
    <RouteLink to={routeHash(settingsHome(narrow))} label="Settings" style={frame} hoverStyle={lit} {...topTip('Settings')} onPress={hideRailTip}>
      <Icon name="cog" size={ICON_SIZE.md} color={palette.link} />
    </RouteLink>
  );
}

export function PaneFooter({ settings, onLock }: { settings: boolean; onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row height={CHAT_TOP_BAR} align="center" gap={4} padding={{ left: PANE_GUTTER - ACCOUNT_PAD, right: PANE_GUTTER }} border={{ top: side(palette.border) }}>
      <Column weight={1} minWidth={0}>
        <AccountSwitch onLock={onLock} />
      </Column>
      <SettingsLink active={settings} />
    </Row>
  );
}
