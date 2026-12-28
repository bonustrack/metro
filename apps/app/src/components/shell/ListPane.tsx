import { type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { List } from '@stage-labs/kit/react-native/list';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { LOGO_ASPECT, MetroLogo } from '../MetroLogo.js';
import { RouteLink } from '../RouteLink.js';
import { side } from '../ui/edges.js';
import { RoundLink } from '../ui/RoundButton.js';
import { CHAT_TOP_BAR, GHOST_BUTTON_WIDTH, ICON_SIZE, PANE_AXIS, PANE_GUTTER } from '../ui/sizes.js';
import { PaneToggle } from './PaneToggle.js';
import { useSwipesTabs } from '../../lib/media.js';
import { SHRINK, SWIPED, webOnly } from '../../lib/style.js';

const HEAD_GAP = 20;

const BACK_PULL = (GHOST_BUTTON_WIDTH - ICON_SIZE.lg) / 2;
const LOGO_MAX = 24;
const LOGO = LOGO_MAX / LOGO_ASPECT;

const styles = StyleSheet.create({ scroll: { flex: 1 }, content: { paddingBottom: 24 }, logo: { marginLeft: PANE_AXIS - PANE_GUTTER - LOGO_MAX / 2 } });

const SELF_SCROLL = StyleSheet.flatten([styles.scroll, styles.content, webOnly({ overflowY: 'auto', minHeight: 0 })]);

const SWIPED_SCROLL = StyleSheet.flatten([SELF_SCROLL, SWIPED]);

export interface PaneLink {
  label: string;
  to: string;
}

export function PaneScroll({ top = HEAD_GAP, children }: { top?: number; children: ReactNode }): ReactNode {
  const swipes = useSwipesTabs();
  const room = { paddingTop: top };
  if (Platform.OS === 'web') return <View style={[swipes ? SWIPED_SCROLL : SELF_SCROLL, room]}>{children}</View>;
  return (
    <List style={styles.scroll} contentContainerStyle={StyleSheet.flatten([styles.content, room])} keyboardShouldPersistTaps="handled">
      {children}
    </List>
  );
}

function BackButton({ back }: { back: PaneLink }): ReactNode {
  return <RoundLink to={back.to} label={back.label} icon="arrowLeft" size={ICON_SIZE.lg} />;
}

function Heading({ title, back, home }: { title: string; back?: PaneLink; home?: PaneLink }): ReactNode {
  const palette = useKitPalette();
  if (home !== undefined)
    return (
      <RouteLink to={home.to} label={home.label} style={styles.logo}>
        <MetroLogo size={LOGO} color={palette.link} />
      </RouteLink>
    );
  return (
    <Row align="center" gap={4} minWidth={0} margin={back === undefined ? undefined : { left: -BACK_PULL }} style={SHRINK}>
      {back === undefined ? null : <BackButton back={back} />}
      <Text accessibilityRole="header" size="xl" fontWeight="semibold" numberOfLines={1} style={SHRINK}>
        {title}
      </Text>
    </Row>
  );
}

interface ListPaneProps {
  title: string;
  action?: ReactNode;
  back?: PaneLink;
  home?: PaneLink;
  children: ReactNode;
}

export function ListPane({ title, action, back, home, children }: ListPaneProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Column weight={1} minHeight={0}>
      <Row height={CHAT_TOP_BAR} align="center" justify="spaceBetween" gap={10} padding={{ x: PANE_GUTTER }} border={{ bottom: side(palette.border) }}>
        <Row align="center" gap={6} minWidth={0} style={SHRINK}>
          <Heading title={title} back={back} home={home} />
        </Row>
        <Row align="center" gap={10}>
          {action}
          <PaneToggle />
        </Row>
      </Row>
      <PaneScroll>{children}</PaneScroll>
    </Column>
  );
}
