import { Platform, type TextStyle, type ViewStyle } from 'react-native';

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

export const SWIPED = webOnly({ touchAction: 'pan-y pinch-zoom' });
