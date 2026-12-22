import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { DROPDOWN_MENU, DropdownMenu, DropdownMenuItem, DropdownMenuSheet } from '@stage-labs/kit/react-native/menu';
import { dismissContextMenuProps, type ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { withAlpha } from '@stage-labs/kit/badge';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Button, type ButtonProps } from '@stage-labs/kit/react-native/button';
import { iconOf, type IconName } from './Icon.js';
import { useIsNarrow, useIsTouch } from '../lib/media.js';
import { SHRINK } from '../lib/style.js';
import { useHover } from './ui/hover.js';
import { placement, type Anchor, type Placement } from '../lib/menu-placement.js';

export interface MenuItem {
  label: string;
  icon?: IconName;
  leading?: ReactNode;
  selected?: boolean;
  separated?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

interface TriggerButton {
  label?: string;
  icon?: ReactNode;
  color?: 'primary' | 'secondary';
  size?: 'sm' | 'md';
  style?: ButtonProps['style'];
  textStyle?: ButtonProps['textStyle'];
}

export function measure(view: View | null): Promise<Anchor | null> {
  return new Promise((resolve) => {
    if (view === null) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, width, height) => {
      resolve({ x, y, width, height });
    });
  });
}

function MenuSeparator(): ReactNode {
  const palette = useKitPalette();
  const line = { height: DROPDOWN_MENU.separator, backgroundColor: withAlpha(palette.text, DROPDOWN_MENU.separatorAlpha) };
  return <View style={line} />;
}

function MenuItems({ items, onClose }: { items: MenuItem[]; onClose: () => void }): ReactNode {
  return items.map((item, index) => (
    <Fragment key={item.label}>
      {(item.danger === true || item.separated === true) && index > 0 ? <MenuSeparator /> : null}
      <DropdownMenuItem
        label={item.label}
        icon={item.leading}
        iconName={item.icon === undefined ? undefined : iconOf(item.icon)}
        danger={item.danger}
        selected={item.selected}
        onPress={() => {
          onClose();
          item.onSelect();
        }}
      />
    </Fragment>
  ));
}

const SPILL: ViewStyle = { overflow: 'visible' };

export type MenuSide = 'left' | 'right' | 'sheet';

function AnchoredPanel({ at, onClose, scroll = true, children }: { at: Placement | null; onClose: () => void; scroll?: boolean; children: ReactNode }): ReactNode {
  const { maxHeight, minWidth, ...edges } = at ?? { maxHeight: 0 };
  const position: ViewStyle = { position: 'absolute', ...edges, ...(minWidth === undefined ? {} : { minWidth }) };
  return (
    <Modal open={at !== null} onClose={onClose} animationType="none" backdropColor="transparent" fullBleedPanel>
      <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} {...dismissContextMenuProps(onClose)}>
        <Pressable accessible={false} onPress={(e) => { e.stopPropagation(); }} style={position}>
          <DropdownMenu maxHeight={scroll ? maxHeight : undefined} style={scroll ? undefined : SPILL}>{children}</DropdownMenu>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function PointMenu({ at, items, onClose }: { at: ContextMenuPoint | null; items: MenuItem[]; onClose: () => void }): ReactNode {
  const viewport = useWindowDimensions();
  const touch = useIsTouch();
  const body = <MenuItems items={items} onClose={onClose} />;
  if (touch) return <DropdownMenuSheet open={at !== null} onClose={onClose}>{body}</DropdownMenuSheet>;
  const place = at === null ? null : placement({ ...at, width: 0, height: 0 }, 'start', viewport, 0);
  return <AnchoredPanel at={place} onClose={onClose}>{body}</AnchoredPanel>;
}

interface DropdownProps {
  items?: MenuItem[];
  menu?: (close: () => void, room: number, side: MenuSide) => ReactNode;
  label: string;
  align?: 'start' | 'end';
  matchWidth?: boolean;
  button?: TriggerButton;
  style?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  shrink?: boolean;
  onHoverIn?: (event: { currentTarget: unknown }) => void;
  onHoverOut?: () => void;
  onClose?: () => void;
  children?: ReactNode | ((lit: boolean) => ReactNode);
}

const faceOf = (children: DropdownProps['children'], lit: boolean): ReactNode => (typeof children === 'function' ? children(lit) : children);

function useFocusBack(target: RefObject<View | null>, open: boolean): void {
  const touch = useIsTouch();
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && !touch && Platform.OS === 'web') target.current?.focus();
    was.current = open;
  }, [open, touch, target]);
}

interface TriggerState {
  press: RefObject<View | null>;
  lit: boolean;
  hover: ReturnType<typeof useHover>[1];
}

export type MenuPosition = Placement | 'sheet';

export function useDropdownTrigger(opened: boolean, custom = true): TriggerState {
  const [hovered, hover] = useHover();
  const press = useRef<View>(null);
  useFocusBack(press, opened && custom);
  return { press, lit: hovered || (opened && custom), hover };
}

interface TriggerProps extends Omit<DropdownProps, 'menu' | 'items' | 'onClose'> {
  opened: boolean;
  custom?: boolean;
  onOpen: (position: MenuPosition) => void;
}

export function DropdownTrigger({ opened, onOpen, custom = true, label, align = 'end', matchWidth = false, button, style, hoverStyle, shrink = false, onHoverIn, onHoverOut, children }: TriggerProps): ReactNode {
  const narrow = useIsNarrow();
  const viewport = useWindowDimensions();
  const trigger = useRef<View>(null);
  const { press, lit, hover } = useDropdownTrigger(opened, custom);
  const open = (): void => {
    if (narrow) {
      onOpen('sheet');
      return;
    }
    measure(trigger.current)
      .then((box) => {
        if (box !== null) onOpen({ ...placement(box, align, viewport), ...(matchWidth ? { minWidth: box.width } : {}) });
      })
      .catch(() => undefined);
  };
  return (
    <View ref={trigger} collapsable={false} style={shrink ? SHRINK : undefined}>
      {button === undefined ? (
        <Pressable ref={press} accessibilityRole="button" accessibilityLabel={label} aria-expanded={opened} onPress={open} onHoverIn={(event) => { hover.onHoverIn(); onHoverIn?.(event); }} onHoverOut={() => { hover.onHoverOut(); onHoverOut?.(); }} style={[style, lit ? hoverStyle : null]}>
          {faceOf(children, lit)}
        </Pressable>
      ) : (
        <Button color={button.color ?? 'primary'} size={button.size ?? 'md'} label={button.label} icon={button.icon} uniform={button.label === undefined} pill={button.label === undefined}
          accessibilityLabel={label} style={button.style} textStyle={button.textStyle} onPress={open} />
      )}
    </View>
  );
}

export function Dropdown({ items, menu, onClose, ...trigger }: DropdownProps): ReactNode {
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const close = (): void => {
    setPosition(null);
    onClose?.();
  };
  return (
    <>
      <DropdownTrigger {...trigger} opened={position !== null} custom={menu !== undefined} onOpen={setPosition} />
      <DropdownPanels position={position} items={items} menu={menu} close={close} />
    </>
  );
}

interface PanelsProps {
  position: MenuPosition | null;
  items?: MenuItem[];
  menu?: DropdownProps['menu'];
  close: () => void;
}

export function DropdownPanels({ position, items = [], menu, close }: PanelsProps): ReactNode {
  const { height: room } = useWindowDimensions();
  const sheet = position === 'sheet';
  const at = sheet ? null : position;
  const body = (height: number, side: MenuSide): ReactNode => (menu === undefined ? <MenuItems items={items} onClose={close} /> : menu(close, height, side));
  return (
    <>
      <AnchoredPanel at={at} onClose={close} scroll={menu === undefined}>
        {body(at?.maxHeight ?? 0, at?.right === undefined ? 'right' : 'left')}
      </AnchoredPanel>
      <DropdownMenuSheet open={sheet} onClose={close} avoidKeyboard={menu !== undefined}>
        {body(room, 'sheet')}
      </DropdownMenuSheet>
    </>
  );
}
