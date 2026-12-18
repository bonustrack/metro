import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import { RoundLink } from '../ui/RoundButton.js';
import { side } from '../ui/edges.js';
import { AVATAR_SIZE, CHAT_TOP_BAR, PANE_AXIS, PANE_GUTTER } from '../ui/sizes.js';
import { AccountSwitch } from './OrgSwitch.js';
import { topTip } from './RailTip.js';
import { useIsNarrow } from '../../lib/media.js';
import { settingsHome } from '../../lib/shell-sections.js';

const ACCOUNT_PAD = 8;

function SettingsLink(): ReactNode {
  const narrow = useIsNarrow();
  return <RoundLink to={routeHash(settingsHome(narrow))} label="Settings" icon="cog" tip={topTip('Settings')} />;
}

export function PaneFooter({ onLock }: { onLock: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row height={CHAT_TOP_BAR} align="center" gap={4} padding={{ left: PANE_AXIS - AVATAR_SIZE.pane / 2 - ACCOUNT_PAD, right: PANE_GUTTER }} border={{ top: side(palette.border) }}>
      <Column weight={1} minWidth={0}>
        <AccountSwitch onLock={onLock} />
      </Column>
      <SettingsLink />
    </Row>
  );
}
