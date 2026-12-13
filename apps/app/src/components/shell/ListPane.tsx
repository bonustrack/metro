import { type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { List } from '@stage-labs/kit/react-native/list';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { LOGO_ASPECT, MetroLogo } from '../MetroLogo.js';
import { RouteLink } from '../RouteLink.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { roundFrame, roundHover } from '../ui/RoundButton.js';
import { CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER, ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { PaneToggle } from './PaneToggle.js';
import { bottomTip, hideRailTip } from './RailTip.js';
import { openJump } from '../../lib/jump-store.js';
import { SHRINK, webOnly } from '../../lib/style.js';

const HEAD_GAP = 20;

const styles = StyleSheet.create({ scroll: { flex: 1 }, content: { paddingTop: HEAD_GAP, paddingBottom: 24 } });

const SELF_SCROLL = StyleSheet.flatten([styles.scroll, styles.content, webOnly({ overflowY: 'auto', minHeight: 0 })]);

const BACK_PULL = (ROUND_BUTTON_SIZE - ICON_SIZE.lg) / 2;
const LOGO_MAX = 24;
const LOGO = LOGO_MAX / LOGO_ASPECT;

export interface PaneLink {
  label: string;
  to: string;
}

function PaneScroll({ children }: { children: ReactNode }): ReactNode {
  if (Platform.OS === 'web') return <View style={SELF_SCROLL}>{children}</View>;
  return (
    <List style={styles.scroll} contentContainerStyle={styles.content}>
      {children}
    </List>
  );
}

function BackButton({ back }: { back: PaneLink }): ReactNode {
  const palette = useKitPalette();
  return (
    <RouteLink to={back.to} label={back.label} style={roundFrame(palette, true)} hoverStyle={roundHover(palette, true)}>
      <Icon name="arrowLeft" size={ICON_SIZE.lg} color={palette.link} />
    </RouteLink>
  );
}

function JumpButton(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = bottomTip('Jump', '⌘K');
  const frame = StyleSheet.flatten([roundFrame(palette), hovered ? roundHover(palette) : null]);
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel="Jump" onPress={() => { hideRailTip(); openJump(); }} style={frame}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}>
      <Icon name="search" size={ICON_SIZE.md} color={palette.link} />
    </Pressable>
  );
}

function Heading({ title, back, home }: { title: string; back?: PaneLink; home?: PaneLink }): ReactNode {
  const palette = useKitPalette();
  if (home !== undefined)
    return (
      <RouteLink to={home.to} label={home.label}>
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
  search?: boolean;
  children: ReactNode;
}

export function ListPane({ title, action, back, home, search = true, children }: ListPaneProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Column weight={1} minHeight={0}>
      <Row height={CHAT_TOP_BAR} align="center" justify="spaceBetween" gap={10} padding={{ x: PANE_GUTTER }} border={{ bottom: side(palette.border) }}>
        <Row align="center" gap={6} minWidth={0} style={SHRINK}>
          <Heading title={title} back={back} home={home} />
        </Row>
        <Row align="center" gap={10}>
          {search ? <JumpButton /> : null}
          {action}
          <PaneToggle />
        </Row>
      </Row>
      <PaneScroll>{children}</PaneScroll>
    </Column>
  );
}
