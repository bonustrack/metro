import { Platform, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';

export const SHRINK = { flexShrink: 1, minWidth: 0 } as const;

export const GROW = { flexGrow: 1, minWidth: 0 } as const;

export const NO_SHRINK = { flexShrink: 0 } as const;

export const CENTER_TEXT: TextStyle = { textAlign: 'center' };

export const FULL_WIDTH: ViewStyle = { alignSelf: 'stretch' };

export const CENTER_SELF: ViewStyle = { alignSelf: 'center' };

export const UNSEEN: ViewStyle = { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' };

export const WEB = Platform.OS === 'web';
export const NATIVE_DRIVER = !WEB;

type WebStyle = Record<string, string | number | undefined>;

export const css = (style: WebStyle): ViewStyle => style;

export const webOnly = (style: WebStyle): ViewStyle => (WEB ? css(style) : {});

export const BANNER_VAR = '--metro-banner';

const BANNER = `var(${BANNER_VAR}, 0px)`;

export const belowBanner = (px = 0): string => `calc(${BANNER} + ${String(px)}px)`;

export const screenLess = (px = 0, unit: 'vh' | 'dvh' = 'vh'): string => `calc(100${unit} - ${BANNER} - ${String(px)}px)`;

export const SWIPED = webOnly({ touchAction: 'pan-y pinch-zoom' });

export const UNREACHED: ViewProps = { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };
