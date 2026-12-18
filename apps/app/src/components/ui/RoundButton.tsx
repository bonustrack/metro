import { type ReactNode } from 'react';
import { Pressable, type ViewStyle } from 'react-native';
import { useKitPalette, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { useHover } from './hover.js';
import { GHOST_BUTTON_WIDTH, GHOST_ICON_SIZE, ICON_SIZE, ROUND_BUTTON_SIZE } from './sizes.js';

const DIM = 0.4;

export function roundFrame(palette: KitPalette, ghost = false): ViewStyle {
  return { width: ghost ? GHOST_BUTTON_WIDTH : ROUND_BUTTON_SIZE, height: ROUND_BUTTON_SIZE, borderRadius: ROUND_BUTTON_SIZE / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: ghost ? 'transparent' : palette.border };
}

export const roundHover = (palette: KitPalette, ghost = false): ViewStyle => (ghost ? {} : { backgroundColor: palette.inputBg });

export const ghostColor = (palette: KitPalette, lit: boolean): string => (lit ? palette.link : palette.sub);

interface Tip {
  onHoverIn: (event: { currentTarget: unknown }) => void;
  onHoverOut: () => void;
}

interface RoundButtonProps {
  label: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  ghost?: boolean;
  tip?: Tip;
}

export function RoundButton({ label, icon, onPress, disabled = false, ghost = false, tip }: RoundButtonProps): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const lit = hovered && !disabled;
  const frame = { ...roundFrame(palette, ghost), ...(lit ? roundHover(palette, ghost) : null), opacity: disabled ? DIM : 1 };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={() => { tip?.onHoverOut(); onPress(); }} onHoverIn={(event) => { hover.onHoverIn(); tip?.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip?.onHoverOut(); }} style={frame}>
      <Icon name={icon} size={ghost ? GHOST_ICON_SIZE : ICON_SIZE.md} color={ghostColor(palette, lit || !ghost)} />
    </Pressable>
  );
}

interface RoundLinkProps {
  to: string;
  label: string;
  icon: IconName;
  size?: number;
  selected?: boolean;
  tip?: Tip;
}

export function RoundLink({ to, label, icon, size = GHOST_ICON_SIZE, selected = false, tip }: RoundLinkProps): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    tip?.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    tip?.onHoverOut();
  };
  return (
    <RouteLink to={to} label={label} style={roundFrame(palette, true)} onHoverIn={enter} onHoverOut={leave} onPress={() => { tip?.onHoverOut(); }}>
      <Icon name={icon} size={size} color={ghostColor(palette, hovered || selected)} />
    </RouteLink>
  );
}
