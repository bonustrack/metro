import { type ReactNode } from 'react';
import { Pressable, type ViewStyle } from 'react-native';
import { useKitPalette, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { useInBar } from '../shell/TopBar.js';
import { useHover } from './hover.js';
import { GHOST_BUTTON_WIDTH, ICON_SIZE, ROUND_BUTTON_SIZE } from './sizes.js';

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

export function RoundButton({ label, icon, onPress, disabled = false, ghost: bare = false, tip }: RoundButtonProps): ReactNode {
  const inBar = useInBar();
  const ghost = bare || inBar;
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const lit = hovered && !disabled;
  const frame = { ...roundFrame(palette, ghost), ...(lit ? roundHover(palette, ghost) : null), opacity: disabled ? DIM : 1 };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={() => { tip?.onHoverOut(); onPress(); }} onHoverIn={(event) => { hover.onHoverIn(); tip?.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip?.onHoverOut(); }} style={frame}>
      <Icon name={icon} size={ghost ? ICON_SIZE.lg : ICON_SIZE.md} color={ghostColor(palette, lit || !ghost)} />
    </Pressable>
  );
}
