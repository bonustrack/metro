import { type ReactNode, useId } from 'react';
import { StyleSheet } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { PaneScroll } from './ListPane.js';
import { belowBanner, webOnly } from '../../lib/style.js';

const BAR_HEIGHT = 52;
export const BAR_GAP = 18;
const FADE = 8;
const TOUCH = 8;
const BACK_END = 8;

const PINNED = webOnly({ position: 'sticky', top: belowBanner(), zIndex: 3 });

const styles = StyleSheet.create({
  fade: { position: 'absolute', right: 0, left: 0, zIndex: 2 },
  back: { justifyContent: 'center', paddingLeft: PANE_GUTTER, paddingRight: BACK_END },
});

export const BAR_ICON_PRESS = { padding: TOUCH, margin: -TOUCH } as const;

export function BarIcon({ name, lit }: { name: IconName; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={name} size={ICON_SIZE.lg} color={lit ? palette.link : palette.text} />;
}

function BarFade({ top = 0 }: { top?: number }): ReactNode {
  const { bg } = useKitPalette();
  const id = `fade${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Column pointerEvents="none" height={FADE} style={[styles.fade, { top }]}>
      <Svg width="100%" height={FADE}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={bg} stopOpacity={1} />
            <Stop offset="1" stopColor={bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height={FADE} fill={`url(#${id})`} />
      </Svg>
    </Column>
  );
}

export function PhonePane({ actions, fixed = false, children }: { actions: ReactNode; fixed?: boolean; children: ReactNode }): ReactNode {
  return (
    <Column weight={1} minHeight={0}>
      <Row height={BAR_HEIGHT} align="center" justify="end" gap={BAR_GAP} padding={{ x: PANE_GUTTER }}>{actions}</Row>
      <Column weight={1} minHeight={0}>
        <BarFade />
        {fixed ? <Column weight={1} minHeight={0} padding={{ top: FADE }}>{children}</Column> : <PaneScroll top={FADE}>{children}</PaneScroll>}
      </Column>
    </Column>
  );
}

export function PhoneBackBar({ to, label }: { to: string; label: string }): ReactNode {
  const { bg } = useKitPalette();
  const [lit, hover] = useHover();
  return (
    <Column background={bg} style={PINNED}>
      <Row height={BAR_HEIGHT} align="stretch">
        <RouteLink to={to} label={label} style={styles.back} {...hover}>
          <BarIcon name="arrowLeft" lit={lit} />
        </RouteLink>
      </Row>
      <BarFade top={BAR_HEIGHT} />
    </Column>
  );
}
