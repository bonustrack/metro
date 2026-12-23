import { useEffect, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, View, type TextInput } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette, useKitScheme, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import { isRecord } from '@metro-labs/client/read';
import { Icon } from '../Icon.js';
import { RoundButton } from '../ui/RoundButton.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ZdrBadge } from './ModelName.js';
import type { EffortChoice, EffortRow } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { useIsTouch } from '../../lib/media.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';
import { fillColor, selectedColor } from '../../lib/theme.js';

export const ROW_PAD = PANE_GUTTER;
const CHIP_HEIGHT = 26;
const SEARCH_ICON = 20;
const COUNT_WIDTH = 76;
const ZDR_WIDTH = 68;
const CLEAR_WIDTH = 44;

const styles = StyleSheet.create({
  clear: { width: 44, height: 44, marginRight: -12, alignItems: 'center', justifyContent: 'center' },
  target: { alignSelf: 'stretch', justifyContent: 'center', paddingLeft: 4, minWidth: 44, flexShrink: 0 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: CHIP_HEIGHT, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1 },
  bar: { minHeight: CHAT_TOP_BAR, flexDirection: 'row', alignItems: 'center', paddingHorizontal: PANE_GUTTER, gap: 8, borderBottomWidth: 1 },
  textAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  effort: { minHeight: CHAT_TOP_BAR, paddingHorizontal: PANE_GUTTER, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  level: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});

function PanelIcon({ icon, label, press }: { icon: 'close' | 'arrowLeft'; label: string; press: () => void }): ReactNode {
  const touch = useIsTouch();
  const palette = useKitPalette();
  if (!touch) return <RoundButton label={label} icon={icon} ghost onPress={press} />;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} style={styles.textAction}>
      <Icon name={icon} size={ICON_SIZE.md} color={palette.sub} />
    </Pressable>
  );
}

export function Header({ all, edit, toggle, back, close, full }: { full: boolean; all: boolean; edit: boolean; toggle: () => void; back: () => void; close: () => void }): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const action = edit ? 'Done' : 'Edit';
  return (
    <View style={[styles.bar, { borderBottomColor: palette.border }]}>
      {all ? <PanelIcon label="Back to favorites" icon="arrowLeft" press={back} /> : null}
      <Column weight={1}><Text size="xl" accessibilityRole="header">{all ? 'All models' : 'Model'}</Text></Column>
      {touch && full ? (
        <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={toggle} style={styles.textAction}>
          <Text size="sm" color={edit ? 'link' : 'text'}>{action}</Text>
        </Pressable>
      ) : null}
      <PanelIcon label="Close model picker" icon="close" press={close} />
    </View>
  );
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

interface SearchProps {
  query: string;
  count: number | null;
  change: (text: string) => void;
  clear: () => void;
  filter: boolean;
  zdrOnly: boolean;
  onFilter: (on: boolean) => void;
}

export function SearchRow({ query, count, change, clear, filter, zdrOnly, onFilter }: SearchProps): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const trailingWidth = (count === null ? 0 : COUNT_WIDTH) + (filter ? ZDR_WIDTH : 0) + (query === '' ? 0 : CLEAR_WIDTH);
  const trailing = trailingWidth === 0 ? undefined : (
    <Row align="center" gap={8}>
      {count === null ? null : <Text size="xs" color="secondary" numberOfLines={1} style={NO_SHRINK} accessibilityLiveRegion="polite">{`${String(count)} ${count === 1 ? 'model' : 'models'}`}</Text>}
      {filter ? <ZdrChip on={zdrOnly} onToggle={onFilter} /> : null}
      {query === '' ? null : (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={clear} style={styles.clear}>
          <Icon name="close" size={ICON_SIZE.md} color={palette.sub} />
        </Pressable>
      )}
    </Row>
  );
  return (
    <Column padding={{ x: PANE_GUTTER, top: 16, bottom: 4 }}>
      <TextField appearance="filled" name="chat-model-search" value={query} placeholder="Search models" autoFocus={!touch} onChangeText={change}
        leading={<Icon name="search" size={SEARCH_ICON} color={palette.sub} />} trailing={trailing} trailingWidth={trailingWidth}
        inputProps={{ ...SEARCH_INPUT_PROPS, accessibilityLabel: 'Search models', autoCapitalize: 'none', autoCorrect: false, spellCheck: false, returnKeyType: 'done' }} />
    </Column>
  );
}

interface EffortProps {
  levels: EffortRow[];
  open: boolean;
  toggle: () => void;
  choose: (value: EffortChoice) => void;
}

export function Effort({ levels, open, toggle, choose }: EffortProps): ReactNode {
  const palette = useKitPalette();
  const [over, hover] = useHover();
  const shown = levels.find((choice) => choice.checked)?.word ?? 'Set by model';
  const available = levels.length > 0;
  return (
    <Column border={{ top: side(palette.border) }}>
      <Pressable testID="model-effort" accessibilityRole="button" accessibilityLabel={`Reasoning effort: ${shown}`} aria-expanded={open}
        onPress={toggle} disabled={!available} style={styles.effort} {...hover}>
        <Text size="sm" color="secondary">Reasoning effort</Text>
        <Row align="center" gap={6}>
          <Text size="sm" color={over ? 'link' : 'text'}>{shown}</Text>
          {available ? <Icon name="selector" size={ICON_SIZE.sm} color={palette.sub} /> : null}
        </Row>
      </Pressable>
      {available && open ? (
        <Row gap={2} padding={{ x: ROW_PAD, bottom: 10 }}>
          {levels.map(({ choice, word, checked, tag }) => (
            <Pressable accessibilityRole="button" key={word} accessibilityLabel={tag === null ? word : `${word}, ${tag}`} aria-pressed={checked}
              onPress={() => { choose(choice); }} style={[styles.level, checked && { backgroundColor: selectedColor(palette) }]}>
              <Text size="sm" color={checked ? 'link' : 'text'}>{word}</Text>
            </Pressable>
          ))}
        </Row>
      ) : null}
    </Column>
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
    </>
  );
}
