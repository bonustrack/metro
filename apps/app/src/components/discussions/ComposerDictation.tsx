import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View, type TextStyle, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import type { FieldMenu } from './ComposerMentions.js';
import { formatElapsed, shortLangLabel } from '../../lib/chat-dictation.js';
import { GROW, NATIVE_DRIVER, NO_SHRINK, WEB, webOnly } from '../../lib/style.js';
import type { ComposerDictationState } from '../../lib/use-composer-dictation.js';

const BUTTON = 38;
const ACTION = 34;
const WAVE_MAX = 20;
const WAVE_MIN = 3;
const BAR_WIDTH = 2.5;
const DOT_SIZE = 7;

const BAR_MOTION = webOnly({ transition: 'height 70ms ease-out' });
const TABULAR: TextStyle = { fontVariant: ['tabular-nums'] };

const styles = StyleSheet.create({
  button: { width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center' },
  action: { width: ACTION, height: ACTION, borderRadius: ACTION / 2, alignItems: 'center', justifyContent: 'center' },
  lang: { height: 24, paddingHorizontal: 8, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2 },
  waveWrap: { height: WAVE_MAX + 4, alignItems: 'center' },
  bar: { width: BAR_WIDTH, borderRadius: BAR_WIDTH },
  dim: { opacity: 0.4 },
});

export function joinDictationMenu(dictation: ComposerDictationState, rawMenu: FieldMenu): FieldMenu {
  return {
    selection: dictation.selection ?? rawMenu.selection,
    onSelection: (range) => {
      dictation.onSelection(range);
      rawMenu.onSelection(range);
    },
    onKey: (event) => {
      if (WEB && dictation.active && event.nativeEvent.key === 'Escape') {
        event.preventDefault();
        dictation.finish();
        return true;
      }
      return rawMenu.onKey(event);
    },
  };
}

function usePulseOpacity(): Animated.Value {
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, { toValue: 0.35, duration: 650, useNativeDriver: NATIVE_DRIVER }),
        Animated.timing(value, { toValue: 1, duration: 650, useNativeDriver: NATIVE_DRIVER }),
      ]),
    );
    loop.start();
    return () => { loop.stop(); };
  }, [value]);
  return value;
}

interface TipPressProps {
  label: string;
  tip: string;
  disabled?: boolean;
  onPress: () => void;
  style: (hovered: boolean, pressed: boolean) => ViewStyle;
  children: (hovered: boolean) => ReactNode;
}

function TipPress({ label, tip, disabled = false, onPress, style, children }: TipPressProps): ReactNode {
  const [hovered, hover] = useHover();
  const shown = topTip(tip);
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    shown.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onPressIn={hideRailTip}
      onHoverIn={enter}
      onHoverOut={leave}
      style={({ pressed }) => style(hovered, pressed)}
    >
      {children(hovered)}
    </Pressable>
  );
}

export function DictateButton({ state, disabled }: { state: ComposerDictationState; disabled: boolean }): ReactNode {
  const palette = useKitPalette();
  if (!state.available) return null;
  const off = disabled || state.phase !== 'idle';
  return (
    <TipPress
      label="Dictate"
      tip="Dictate"
      disabled={off}
      onPress={state.start}
      style={(hovered, pressed) => StyleSheet.flatten([styles.button, hovered || pressed ? { backgroundColor: palette.inputBg } : null, disabled ? styles.dim : null])}
    >
      {(hovered) => (state.phase === 'preparing' ? <Spinner /> : <Icon name="microphone" size={ICON_SIZE.md} color={hovered && !off ? palette.link : palette.text} />)}
    </TipPress>
  );
}

function WaveformBars({ levels }: { levels: readonly number[] }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={2.5} style={styles.waveWrap}>
      {levels.map((level, index) => {
        const height = Math.round(WAVE_MIN + level * (WAVE_MAX - WAVE_MIN));
        return <View key={index} style={StyleSheet.flatten([styles.bar, BAR_MOTION, { height, backgroundColor: palette.link }])} />;
      })}
    </Row>
  );
}

function LiveDot(): ReactNode {
  const palette = useKitPalette();
  const opacity = usePulseOpacity();
  return <Animated.View style={StyleSheet.flatten([styles.dot, { backgroundColor: palette.danger, opacity }])} />;
}

function LangToggle({ lang, langs, onCycle }: { lang: string; langs: readonly string[]; onCycle: () => void }): ReactNode {
  const palette = useKitPalette();
  if (langs.length < 2) return null;
  const short = shortLangLabel(lang);
  return (
    <TipPress
      label={`Dictation language ${short}`}
      tip="Switch language"
      onPress={onCycle}
      style={(hovered, pressed) => StyleSheet.flatten([styles.lang, { backgroundColor: hovered || pressed ? palette.bg : palette.inputBg }])}
    >
      {(hovered) => <Text size="3xs" fontWeight="semibold" color={hovered ? 'link' : 'secondary'}>{short}</Text>}
    </TipPress>
  );
}

export function DictationBar({ state }: { state: ComposerDictationState }): ReactNode {
  const palette = useKitPalette();
  if (state.phase === 'downloading') {
    return (
      <Row align="center" gap={8} padding={{ left: 8 }} style={GROW}>
        <Spinner />
        <Text size="xs" color="secondary" numberOfLines={1}>Downloading speech model...</Text>
        <Column weight={1} />
        <TipPress
          label="Cancel download"
          tip="Cancel"
          onPress={state.discard}
          style={(hovered, pressed) => StyleSheet.flatten([styles.action, hovered || pressed ? { backgroundColor: palette.inputBg } : null])}
        >
          {(hovered) => <Icon name="close" size={ICON_SIZE.sm} color={hovered ? palette.link : palette.text} />}
        </TipPress>
      </Row>
    );
  }
  return (
    <Row align="center" gap={8} padding={{ left: 8 }} style={GROW}>
      <Row align="center" gap={8} style={NO_SHRINK}>
        <LiveDot />
        <WaveformBars levels={state.levels} />
        <Text size="2xs" color="secondary" style={TABULAR}>{formatElapsed(state.elapsed)}</Text>
        <LangToggle lang={state.lang} langs={state.langs} onCycle={state.cycleLang} />
      </Row>
      <Column weight={1} />
      <Row align="center" gap={4} style={NO_SHRINK}>
        <TipPress
          label="Discard dictation"
          tip="Discard"
          onPress={state.discard}
          style={(hovered, pressed) => StyleSheet.flatten([styles.action, hovered || pressed ? { backgroundColor: palette.inputBg } : null])}
        >
          {(hovered) => <Icon name="close" size={ICON_SIZE.sm} color={hovered ? palette.link : palette.text} />}
        </TipPress>
        <TipPress
          label="Done dictating"
          tip="Done"
          onPress={state.finish}
          style={(hovered, pressed) => StyleSheet.flatten([styles.action, { backgroundColor: hovered || pressed ? palette.bg : palette.inputBg }])}
        >
          {() => <Icon name="check" size={ICON_SIZE.sm} color={palette.link} />}
        </TipPress>
      </Row>
    </Row>
  );
}
