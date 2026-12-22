import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View, type TextStyle, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown, type MenuItem } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { GHOST_ICON_SIZE, ICON_SIZE, ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import type { FieldMenu } from './ComposerMentions.js';
import { AUTO_SPEECH_LANG, formatElapsed, langDisplayName, langTriggerLabel } from '../../lib/chat-dictation.js';
import { GROW, NATIVE_DRIVER, NO_SHRINK, SHRINK, WEB, webOnly } from '../../lib/style.js';
import type { ComposerDictationState } from '../../lib/use-composer-dictation.js';

const WAVE_MAX = 20;
const WAVE_MIN = 3;
const BAR_WIDTH = 2.5;
const DOT_SIZE = 7;

const BAR_MOTION = webOnly({ transition: 'height 70ms ease-out' });
const TABULAR: TextStyle = { fontVariant: ['tabular-nums'] };

const styles = StyleSheet.create({
  button: { width: ROUND_BUTTON_SIZE, height: ROUND_BUTTON_SIZE, borderRadius: ROUND_BUTTON_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  lang: { height: 24, paddingLeft: 8, paddingRight: 5, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, flexShrink: 0 },
  waveWrap: { height: WAVE_MAX + 4, alignItems: 'center', flexShrink: 0 },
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
  onPressIn?: () => void;
  onPressOut?: () => void;
  style: (hovered: boolean, pressed: boolean) => ViewStyle;
  children: (hovered: boolean) => ReactNode;
}

function TipPress({ label, tip, disabled = false, onPress, onPressIn, onPressOut, style, children }: TipPressProps): ReactNode {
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
  const pressIn = (): void => {
    hideRailTip();
    onPressIn?.();
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onPressIn={pressIn}
      onPressOut={onPressOut}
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
  const held = state.holding && state.phase === 'listening';
  const off = disabled || (!state.holding && state.phase !== 'idle');
  const bg = (hovered: boolean, pressed: boolean): ViewStyle | null => {
    if (held) return { backgroundColor: palette.link };
    return hovered || pressed ? { backgroundColor: palette.inputBg } : null;
  };
  const iconColor = (hovered: boolean): string => {
    if (held) return palette.bg;
    return hovered && !off ? palette.link : palette.text;
  };
  return (
    <TipPress
      label="Dictate"
      tip="Click or hold to dictate"
      disabled={off}
      onPress={state.start}
      onPressIn={state.pressIn}
      onPressOut={state.pressOut}
      style={(hovered, pressed) => StyleSheet.flatten([styles.button, bg(hovered, pressed), disabled ? styles.dim : null])}
    >
      {(hovered) => (state.phase === 'preparing' ? <Spinner /> : <Icon name="microphone" size={GHOST_ICON_SIZE} color={iconColor(hovered)} />)}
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

function LangPicker({ state }: { state: ComposerDictationState }): ReactNode {
  const palette = useKitPalette();
  if (state.langs.length < 2 && !state.autoDetect) return null;
  const label = langTriggerLabel(state.lang, state.detectedLang);
  const autoItems: MenuItem[] = state.autoDetect
    ? [{ label: 'Auto', selected: state.lang === AUTO_SPEECH_LANG, onSelect: () => { state.selectLang(AUTO_SPEECH_LANG); } }]
    : [];
  const langItems: MenuItem[] = state.langs.map((tag, index) => ({
    label: langDisplayName(tag),
    selected: tag === state.lang,
    separated: (index === 0 && state.autoDetect) || (state.preferredCount > 0 && index === state.preferredCount),
    onSelect: () => { state.selectLang(tag); },
  }));
  const items: MenuItem[] = [...autoItems, ...langItems];
  const triggerStyle = [styles.lang, { backgroundColor: palette.inputBg }];
  const hoverStyle = { backgroundColor: palette.bg };
  return (
    <Dropdown label={`Dictation language ${label}`} align="start" items={items} style={triggerStyle} hoverStyle={hoverStyle} shrink>
      {(lit) => (
        <>
          <Text size="3xs" fontWeight="semibold" color={lit ? 'link' : 'secondary'} numberOfLines={1} style={SHRINK}>{label}</Text>
          <Icon name="chevronDown" size={14} color={lit ? palette.link : palette.sub} />
        </>
      )}
    </Dropdown>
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
        {state.holding ? null : (
          <TipPress
            label="Cancel download"
            tip="Cancel"
            onPress={state.discard}
            style={(hovered, pressed) => StyleSheet.flatten([styles.button, hovered || pressed ? { backgroundColor: palette.inputBg } : null])}
          >
            {(hovered) => <Icon name="close" size={GHOST_ICON_SIZE} color={hovered ? palette.link : palette.text} />}
          </TipPress>
        )}
      </Row>
    );
  }
  return (
    <Row align="center" gap={8} padding={{ left: 8 }} style={GROW}>
      <Row align="center" gap={8} style={SHRINK}>
        <LiveDot />
        <WaveformBars levels={state.levels} />
        <Text size="2xs" color="secondary" style={[TABULAR, NO_SHRINK]}>{formatElapsed(state.elapsed)}</Text>
        <LangPicker state={state} />
      </Row>
      <Column weight={1} />
      {state.holding ? null : (
        <Row align="center" gap={4} style={NO_SHRINK}>
          <TipPress
            label="Discard dictation"
            tip="Discard"
            onPress={state.discard}
            style={(hovered, pressed) => StyleSheet.flatten([styles.button, hovered || pressed ? { backgroundColor: palette.inputBg } : null])}
          >
            {(hovered) => <Icon name="close" size={GHOST_ICON_SIZE} color={hovered ? palette.link : palette.text} />}
          </TipPress>
          <TipPress
            label="Done dictating"
            tip="Done"
            onPress={state.finish}
            style={(hovered, pressed) => StyleSheet.flatten([styles.button, { backgroundColor: hovered || pressed ? palette.bg : palette.inputBg }])}
          >
            {() => <Icon name="check" size={ICON_SIZE.md} color={palette.link} />}
          </TipPress>
        </Row>
      )}
    </Row>
  );
}
