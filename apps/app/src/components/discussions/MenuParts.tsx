import { useEffect, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { withAlpha } from '@stage-labs/kit/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette, useKitScheme, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { EffortLevel } from '@metro-labs/client/api/model-route';
import { isRecord } from '@metro-labs/client/read';
import { Icon } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ZdrBadge } from './ModelName.js';
import { EFFORT_NOTE, effortLabel, effortRows, effortValue, type EffortChoice, type EffortRow } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { useIsTouch } from '../../lib/media.js';
import { GROW, NO_SHRINK, SHRINK } from '../../lib/style.js';
import { fillColor, hoverColor } from '../../lib/theme.js';

export const ROW_PAD = 10;
const SHORT_ROW = DROPDOWN_MENU.lineHeight + 2 * DROPDOWN_MENU.itemPadY;
const TALL_ROW = DROPDOWN_MENU.sheetLineHeight + 2 * DROPDOWN_MENU.sheetItemPadY;
const SEARCH_HEIGHT = 36;
const TALL_SEARCH = 44;
const CHIP_HEIGHT = 26;

export const rowHeight = (tall: boolean): number => (tall ? TALL_ROW : SHORT_ROW);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: ROW_PAD, borderRadius: DROPDOWN_MENU.radius },
  check: { width: ICON_SIZE.sm, alignItems: 'center', flexShrink: 0 },
  field: { flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 0, paddingHorizontal: 0, paddingVertical: 0, borderWidth: 0, backgroundColor: 'transparent' },
  target: { alignSelf: 'stretch', justifyContent: 'center', paddingLeft: 4, flexShrink: 0 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: CHIP_HEIGHT, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1 },
});

function rowFrame(palette: KitPalette, height: number, lit: boolean, pressed: boolean): ViewStyle {
  const fill = pressed ? withAlpha(palette.link, DROPDOWN_MENU.pressedAlpha) : lit ? hoverColor(palette) : 'transparent';
  return StyleSheet.flatten([styles.row, { minHeight: height, backgroundColor: fill }]);
}

interface ChoiceRowProps {
  label: string;
  checked: boolean;
  lit: boolean;
  tall: boolean;
  onPress: () => void;
  onPoint?: () => void;
  onHoverIn?: () => void;
  onHoverOut?: () => void;
  trailing?: ReactNode;
  children: ReactNode;
}

export function ChoiceRow({ label, checked, lit, tall, onPress, onPoint, onHoverIn, onHoverOut, trailing = null, children }: ChoiceRowProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={label} aria-checked={checked} tabIndex={-1} onPress={onPress} onPointerMove={onPoint} onHoverIn={onHoverIn} onHoverOut={onHoverOut}
      style={({ pressed }) => rowFrame(palette, rowHeight(tall), lit, pressed)}>
      {children}
      <View style={GROW} />
      {trailing}
      <View style={styles.check}>{checked ? <Icon name="check" size={ICON_SIZE.sm} color={palette.link} /> : null}</View>
    </Pressable>
  );
}

export function RowTag({ text }: { text: string }): ReactNode {
  return <Text size="xs" color="secondary" numberOfLines={1} style={NO_SHRINK}>{text}</Text>;
}

function LevelRow({ row, tall, onPick }: { row: EffortRow; tall: boolean; onPick: (effort: EffortChoice) => void }): ReactNode {
  const touch = useIsTouch();
  const [hovered, hover] = useHover();
  return (
    <ChoiceRow label={row.tag === null ? row.word : `${row.word}, ${row.tag}`} checked={row.checked} lit={hovered && !touch} tall={tall} onPress={() => { onPick(row.choice); }} {...hover}>
      <Text size="sm" numberOfLines={1} style={NO_SHRINK}>{row.word}</Text>
      {row.tag === null ? null : <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{row.tag}</Text>}
    </ChoiceRow>
  );
}

interface LevelsProps {
  effort: EffortChoice;
  main: EffortLevel | null;
  tall: boolean;
  onPick: (effort: EffortChoice) => void;
}

export function EffortLevels({ effort, main, tall, onPick }: LevelsProps): ReactNode {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Effort">
      {effortRows(effort, main).map((row) => <LevelRow key={row.word} row={row} tall={tall} onPick={onPick} />)}
      <Row padding={{ x: ROW_PAD, top: 6, bottom: 4 }}>
        <Text size="2xs" color="secondary">{EFFORT_NOTE}</Text>
      </Row>
    </View>
  );
}

export interface Search {
  field: RefObject<TextInput | null>;
  query: string;
  zdrOnly: boolean;
  type: (text: string) => void;
  filter: (on: boolean) => void;
}

interface ChipTone {
  fill: string;
  edge: string;
  ink: string;
}

function chipTone(palette: KitPalette, light: boolean, on: boolean, hovered: boolean): ChipTone {
  if (on && light) return { fill: palette.success, edge: 'transparent', ink: palette.bg };
  if (on) return { fill: fillColor(palette.success), edge: 'transparent', ink: palette.success };
  return { fill: 'transparent', edge: palette.border, ink: hovered ? palette.text : palette.sub };
}

function ZdrChip({ on, onToggle }: { on: boolean; onToggle: (on: boolean) => void }): ReactNode {
  const palette = useKitPalette();
  const light = useKitScheme() === 'light';
  const [hovered, hover] = useHover();
  const tone = chipTone(palette, light, on, hovered);
  const frame = StyleSheet.flatten([styles.chip, { backgroundColor: tone.fill, borderColor: tone.edge }]);
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel="ZDR only" aria-checked={on} onPress={() => { onToggle(!on); }} style={styles.target} {...hover}>
      <View style={frame}>
        <Icon name="shieldCheck" size={ICON_SIZE.sm} color={tone.ink} />
        <Text size="2xs" fontWeight="semibold" color={tone.ink}>ZDR</Text>
      </View>
    </Pressable>
  );
}

interface Focusable {
  focus: (options: { preventScroll: boolean }) => void;
}

const focusable = (node: unknown): node is Focusable => isRecord(node) && typeof node.focus === 'function';

export function useFieldFocus(field: RefObject<TextInput | null>): void {
  const touch = useIsTouch();
  useEffect(() => {
    if (touch || Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const back = (): void => {
      const node: unknown = field.current;
      if (focusable(node)) node.focus({ preventScroll: true });
    };
    window.addEventListener('click', back, true);
    return () => {
      window.removeEventListener('click', back, true);
    };
  }, [field, touch]);
}

export function SearchRow({ browse, filter, tall }: { browse: Search; filter: boolean; tall: boolean }): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const height = tall ? TALL_SEARCH : SEARCH_HEIGHT;
  const field = StyleSheet.flatten([styles.field, { height: height - 2 }]);
  return (
    <Row align="center" gap={8} height={height} padding={{ left: 10, right: 5 }} margin={{ bottom: 4 }} radius={9} background={palette.bg}>
      <Icon name="search" size={ICON_SIZE.sm} color={palette.sub} />
      <TextField ref={browse.field} name="chat-model-search" value={browse.query} placeholder="Search models" size="md" autoFocus={!touch} onChangeText={browse.type} style={field}
        inputProps={{ ...SEARCH_INPUT_PROPS, autoCapitalize: 'none', autoCorrect: false, spellCheck: false, returnKeyType: 'done' }} />
      {filter ? <ZdrChip on={browse.zdrOnly} onToggle={browse.filter} /> : null}
    </Row>
  );
}

function lineFrame(palette: KitPalette, tall: boolean, lit: boolean): ViewStyle {
  return StyleSheet.flatten([styles.row, { minHeight: rowHeight(tall), backgroundColor: lit ? hoverColor(palette) : 'transparent' }]);
}

interface EffortRowProps {
  effort: EffortChoice;
  main: EffortLevel | null;
  open: boolean;
  tall: boolean;
  onOpen: () => void;
  onHover?: (on: boolean) => void;
}

export function EffortRow({ effort, main, open, tall, onOpen, onHover }: EffortRowProps): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const [hovered, hover] = useHover();
  const enter = (): void => {
    hover.onHoverIn();
    onHover?.(true);
  };
  const leave = (): void => {
    hover.onHoverOut();
    onHover?.(false);
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Effort: ${effortLabel(effort, main)}`} aria-expanded={open} onPress={onOpen} onHoverIn={enter} onHoverOut={leave}
      style={lineFrame(palette, tall, open || (hovered && !touch))}>
      <Text size="sm">Effort</Text>
      <View style={GROW} />
      <Text size="xs" color="secondary" numberOfLines={1} style={NO_SHRINK}>{effortValue(effort, main)}</Text>
      <Icon name="chevronRight" size={ICON_SIZE.sm} color={palette.sub} />
    </Pressable>
  );
}

export function EffortBack({ tall, onBack }: { tall: boolean; onBack: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Back to the models" onPress={onBack} style={lineFrame(palette, tall, false)}>
      <Icon name="chevronLeft" size={ICON_SIZE.sm} color={palette.text} />
      <Text size="sm" fontWeight="semibold">Effort</Text>
    </Pressable>
  );
}

export function LockedModel({ shown }: { shown: ChatModelView }): ReactNode {
  if (shown.kind !== 'shown') return null;
  return (
    <>
      <Column gap={2} padding={{ x: ROW_PAD, y: 6 }}>
        <Row align="center" gap={6}>
          {shown.zdr ? <View style={NO_SHRINK}><ZdrBadge /></View> : null}
          <Text size="sm" numberOfLines={1} style={SHRINK}>{shown.label}</Text>
        </Row>
        <Text size="2xs" color="secondary">Update this agent's server to pick a model per chat.</Text>
      </Column>
      <DropdownMenuSeparator />
    </>
  );
}
