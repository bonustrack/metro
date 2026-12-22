import { useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { withAlpha } from '@stage-labs/kit/badge';
import { DROPDOWN_MENU, DropdownMenuSeparator, useDropdownMenuText } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { SIDE_SECTION_HEAD } from './ChatSideSection.js';
import { useFieldFocus } from './MenuParts.js';
import { useIsTouch } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';

const PICK_ROW = 40;
const SEARCH_ICON = 18;
const LOADING = [112, 76, 96];
const SEARCH_PROPS = { ...SEARCH_INPUT_PROPS, autoCapitalize: 'none', autoCorrect: false, returnKeyType: 'done' } as const;
const LIST_MAX = 320;
const MENU_MIN = 220;
const MENU_MAX = 400;

const styles = StyleSheet.create({
  pen: { height: SIDE_SECTION_HEAD, justifyContent: 'center', paddingLeft: 8 },
  hidden: { opacity: 0 },
  sheet: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: DROPDOWN_MENU.itemGap, minHeight: PICK_ROW, paddingHorizontal: DROPDOWN_MENU.itemPadX, paddingVertical: DROPDOWN_MENU.itemPadY },
  body: { flexDirection: 'row', alignItems: 'center', gap: DROPDOWN_MENU.itemGap, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  check: { width: DROPDOWN_MENU.icon, flexShrink: 0 },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0, maxHeight: LIST_MAX },
});

export function PickNote({ text, danger = false }: { text: string; danger?: boolean }): ReactNode {
  return (
    <Row padding={{ x: DROPDOWN_MENU.itemPadX, y: 10 }}>
      <Text size="xs" color={danger ? 'danger' : 'secondary'}>{text}</Text>
    </Row>
  );
}

function rowFrame(palette: KitPalette, lit: boolean, pressed: boolean): ViewStyle {
  const fill = pressed ? withAlpha(palette.link, DROPDOWN_MENU.pressedAlpha) : lit ? withAlpha(palette.link, DROPDOWN_MENU.hoverAlpha) : 'transparent';
  return StyleSheet.flatten([styles.row, { backgroundColor: fill }]);
}

interface PickRowProps {
  label: string;
  checked: boolean;
  role: 'radio' | 'checkbox' | 'button';
  tabIndex?: 0 | -1;
  onPress: () => void;
  children: ReactNode;
}

export function PickRow({ label, checked, role, tabIndex = -1, onPress, children }: PickRowProps): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const [hovered, hover] = useHover();
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={label} aria-checked={role === 'button' ? undefined : checked} tabIndex={tabIndex} onPress={onPress} {...hover}
      style={({ pressed }) => rowFrame(palette, hovered && !touch, pressed)}>
      <View style={styles.body}>{children}</View>
      {checked ? <Icon name="check" size={DROPDOWN_MENU.icon} color={palette.link} /> : <View style={styles.check} />}
    </Pressable>
  );
}

export function RowText({ text }: { text: string }): ReactNode {
  const menu = useDropdownMenuText();
  return <Text size={menu.size} truncate style={StyleSheet.flatten([menu.style, SHRINK])}>{text}</Text>;
}

export function PickLoading(): ReactNode {
  return (
    <Skeleton>
      {LOADING.map((width) => (
        <View key={width} style={styles.row}>
          <SkeletonText size="sm" width={width} />
        </View>
      ))}
    </Skeleton>
  );
}

interface PickerListProps {
  side: MenuSide;
  room: number;
  width: number;
  children: ReactNode;
}

export function PickerList({ side, room, width, children }: PickerListProps): ReactNode {
  const frame = side === 'sheet' ? styles.sheet : { width: Math.min(Math.max(width, MENU_MIN), MENU_MAX), maxHeight: Math.max(room - 2 * DROPDOWN_MENU.padY, 0) };
  return <View style={frame}>{children}</View>;
}

interface PickerFrameProps {
  name: string;
  placeholder: string;
  query: string;
  onQuery: (text: string) => void;
  onSubmit: () => void;
  side: MenuSide;
  room: number;
  width: number;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function PickerFrame({ name, placeholder, query, onQuery, onSubmit, side, room, width, header, footer, children }: PickerFrameProps): ReactNode {
  const palette = useKitPalette();
  const input = useRef<TextInput>(null);
  const touch = useIsTouch();
  useFieldFocus(input);
  return (
    <PickerList side={side} room={room} width={width}>
      {header}
      <TextField ref={input} appearance="filled" name={name} value={query} placeholder={placeholder} autoFocus={!touch && side !== 'sheet'} onChangeText={onQuery} onSubmit={onSubmit}
        leading={<Icon name="search" size={SEARCH_ICON} color={palette.sub} />} inputProps={SEARCH_PROPS} />
      <DropdownMenuSeparator />
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {children}
      </ScrollView>
      {footer}
    </PickerList>
  );
}

interface EditPenProps {
  label: string;
  icon?: IconName;
  over: boolean;
  menu: (close: () => void, room: number, side: MenuSide) => ReactNode;
  onClose: () => void;
}

export function EditPen({ label, icon = 'pencil', over, menu, onClose }: EditPenProps): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  return (
    <Dropdown label={label} align="end" menu={menu} style={styles.pen} onClose={onClose}>
      {(lit: boolean) => (
        <View style={touch || over || lit ? undefined : styles.hidden}>
          <Icon name={icon} size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />
        </View>
      )}
    </Dropdown>
  );
}
