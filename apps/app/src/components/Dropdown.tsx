import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { DROPDOWN_MENU, DropdownMenu, DropdownMenuItem, DropdownMenuSheet } from '@stage-labs/kit/react-native/menu';
import { dismissContextMenuProps, type ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { withAlpha } from '@stage-labs/kit/badge';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Button, type ButtonProps } from '@stage-labs/kit/react-native/button';
import { iconOf, type IconName } from './Icon.js';
import { useIsNarrow } from '../lib/media.js';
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

function AnchoredPanel({ at, onClose, scroll = true, children }: { at: Placement | null; onClose: () => void; scroll?: boolean; children: ReactNode }): ReactNode {
  const { maxHeight, minWidth, ...edges } = at ?? { maxHeight: 0 };
  const position: ViewStyle = { position: 'absolute', ...edges, ...(minWidth === undefined ? {} : { minWidth }) };
  return (
    <Modal open={at !== null} onClose={onClose} animationType="none" backdropColor="transparent" fullBleedPanel>
      <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} {...dismissContextMenuProps(onClose)}>
        <Pressable accessible={false} onPress={(e) => { e.stopPropagation(); }} style={position}>
          <DropdownMenu maxHeight={scroll ? maxHeight : undefined}>{children}</DropdownMenu>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function PointMenu({ at, items, onClose }: { at: ContextMenuPoint | null; items: MenuItem[]; onClose: () => void }): ReactNode {
  const viewport = useWindowDimensions();
  const place = at === null ? null : placement({ ...at, width: 0, height: 0 }, 'start', viewport, 0);
  return (
    <AnchoredPanel at={place} onClose={onClose}>
      <MenuItems items={items} onClose={onClose} />
    </AnchoredPanel>
  );
}

interface DropdownProps {
  items?: MenuItem[];
  menu?: (close: () => void, room: number) => ReactNode;
  label: string;
  align?: 'start' | 'end';
  matchWidth?: boolean;
  button?: TriggerButton;
  style?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  shrink?: boolean;
  onHoverIn?: (event: { currentTarget: unknown }) => void;
  onHoverOut?: () => void;
  children?: ReactNode;
}

export function Dropdown({ items = [], menu, label, align = 'end', matchWidth = false, button, style, hoverStyle, shrink = false, onHoverIn, onHoverOut, children }: DropdownProps): ReactNode {
  const narrow = useIsNarrow();
  const viewport = useWindowDimensions();
  const trigger = useRef<View>(null);
  const [at, setAt] = useState<Placement | null>(null);
  const [sheet, setSheet] = useState(false);
  const [hovered, hover] = useHover();
  const close = (): void => {
    setAt(null);
    setSheet(false);
  };
  const open = (): void => {
    if (narrow) {
      setSheet(true);
      return;
    }
    measure(trigger.current)
      .then((box) => {
        if (box !== null) setAt({ ...placement(box, align, viewport), ...(matchWidth ? { minWidth: box.width } : {}) });
      })
      .catch(() => undefined);
  };
  return (
    <>
      <View ref={trigger} collapsable={false} style={shrink ? SHRINK : undefined}>
        {button === undefined ? (
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open} onHoverIn={(event) => { hover.onHoverIn(); onHoverIn?.(event); }} onHoverOut={() => { hover.onHoverOut(); onHoverOut?.(); }} style={[style, hovered ? hoverStyle : null]}>
            {children}
          </Pressable>
        ) : (
          <Button color={button.color ?? 'primary'} size={button.size ?? 'md'} label={button.label} icon={button.icon} uniform={button.label === undefined} pill={button.label === undefined}
            accessibilityLabel={label} style={button.style} textStyle={button.textStyle} onPress={open} />
        )}
      </View>
      <Panels at={at} sheet={sheet} items={items} menu={menu} room={viewport.height} close={close} />
    </>
  );
}

interface PanelsProps {
  at: Placement | null;
  sheet: boolean;
  items: MenuItem[];
  menu: DropdownProps['menu'];
  room: number;
  close: () => void;
}

function Panels({ at, sheet, items, menu, room, close }: PanelsProps): ReactNode {
  const body = (height: number): ReactNode => (menu === undefined ? <MenuItems items={items} onClose={close} /> : menu(close, height));
  return (
    <>
      <AnchoredPanel at={at} onClose={close} scroll={menu === undefined}>
        {body(at?.maxHeight ?? 0)}
      </AnchoredPanel>
      <DropdownMenuSheet open={sheet} onClose={close} avoidKeyboard={menu !== undefined}>
        {body(room)}
      </DropdownMenuSheet>
    </>
  );
}
