import { useEffect, useMemo, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { KitThemeProvider, useKitPalette, useKitScheme, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import { semanticPalette } from '@stage-labs/kit/tokens';
import { withAlpha } from '@stage-labs/kit/badge';
import { DROPDOWN_MENU } from '@stage-labs/kit/react-native/menu';
import { chartPrimitiveColor } from '@stage-labs/kit/chart';
import { useScheme, type Scheme } from './scheme-store.js';

function buildPalette(scheme: Scheme): KitPalette {
  const s = semanticPalette(scheme);
  return {
    bg: s.bgColor,
    border: s.borderColor,
    text: s.textColor,
    sub: s.subColor,
    link: s.linkColor,
    primary: s.primaryColor,
    danger: s.dangerColor,
    success: s.successColor,
    inputBg: s.inputBgColor,
    toolbarBg: s.toolbarBgColor,
  };
}

export const hoverColor = (palette: KitPalette): string => withAlpha(palette.link, DROPDOWN_MENU.hoverAlpha);

const FILL_ALPHA = 0.16;
const SHAPE_ALPHA = 0.08;

export const fillColor = (color: string): string => withAlpha(color, FILL_ALPHA);

export const shapeColor = (palette: KitPalette): string => withAlpha(palette.link, SHAPE_ALPHA);

const SELECTED_ALPHA = 0.05;
const HEX = /^#[0-9a-fA-F]{6}$/;

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function blend(top: string, bottom: string, alpha: number): string {
  if (!HEX.test(top) || !HEX.test(bottom)) return withAlpha(top, alpha);
  const under = channels(bottom);
  const mixed = channels(top).map((c, i) => Math.round(c * alpha + (under[i] ?? 0) * (1 - alpha)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export const warningText = (palette: KitPalette): string => blend(palette.link, palette.danger, 0.25);

export const selectedColor = (palette: KitPalette): string => blend(palette.link, palette.bg, SELECTED_ALPHA);

function cssVars(palette: KitPalette): Record<string, string> {
  return { '--metro-bg': palette.bg, '--metro-border': palette.border, '--metro-scrollbar-thumb': palette.sub };
}

function paintDocument(scheme: Scheme, palette: KitPalette): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.colorScheme = scheme;
  root.style.backgroundColor = palette.bg;
  document.body.style.backgroundColor = palette.bg;
  for (const [name, value] of Object.entries(cssVars(palette))) root.style.setProperty(name, value);
}

const SERIES_TOKENS = ['blue-400', 'green-500', 'purple-400', 'yellow-700', 'blue-500', 'orange-600', 'pink-500', 'red-600'] as const;

export function useSeriesColors(): readonly string[] {
  const scheme = useKitScheme();
  const palette = useKitPalette();
  return useMemo(() => SERIES_TOKENS.map((token) => chartPrimitiveColor(token, scheme) ?? palette.link), [scheme, palette]);
}

const MENTION_TOKENS: Record<Scheme, string> = { dark: 'blue-300', light: 'blue-500' };

export function useMentionColor(): string {
  const scheme = useKitScheme();
  const palette = useKitPalette();
  return chartPrimitiveColor(MENTION_TOKENS[scheme], scheme) ?? palette.link;
}

export function ThemeProvider({ children }: { children: ReactNode }): ReactNode {
  const scheme = useScheme();
  const palette = useMemo(() => buildPalette(scheme), [scheme]);
  useEffect(() => {
    paintDocument(scheme, palette);
  }, [scheme, palette]);
  return (
    <KitThemeProvider value={palette} scheme={scheme}>
      {children}
    </KitThemeProvider>
  );
}
