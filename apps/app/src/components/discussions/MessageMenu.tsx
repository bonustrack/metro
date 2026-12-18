import { createContext, type ReactNode, useContext, useState } from 'react';
import { Platform, Pressable, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { PointMenu, type MenuItem } from '../Dropdown.js';
import { copyText } from '../../lib/clipboard.js';
import { lightHaptic } from '../../lib/haptic.js';
import { logError } from '../../lib/log.js';
import { browserMenuWins, noteSelection, selectionAtPress } from '../../lib/message-menu.js';

const WEB = Platform.OS === 'web';

interface MenuEvent {
  preventDefault: () => void;
  clientX: number;
  clientY: number;
  target: Node | null;
  currentTarget: Node;
}

type Open = (point: ContextMenuPoint) => void;

const selected = (): string => window.getSelection()?.toString() ?? '';

function rightClick(open: Open): { onPointerDown: () => void; onContextMenu: (event: MenuEvent) => void } {
  return {
    onPointerDown: () => { noteSelection(selected()); },
    onContextMenu: (event) => {
      if (!event.currentTarget.contains(event.target) || browserMenuWins(event.target, selectionAtPress())) return;
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      open({ x: event.clientX, y: event.clientY });
    },
  };
}

function Frame({ open, style, children }: { open: Open | undefined; style?: StyleProp<ViewStyle>; children: ReactNode }): ReactNode {
  if (open === undefined) return <View style={style}>{children}</View>;
  if (WEB) return <View style={style} {...rightClick(open)}>{children}</View>;
  const hold = (event: GestureResponderEvent): void => {
    lightHaptic();
    open({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
  };
  return <Pressable accessible={false} onLongPress={hold} style={style}>{children}</Pressable>;
}

export const MarkUnreadContext = createContext<(() => void) | null>(null);

export function MessageMenu({ text, style, children }: { text: string | null; style?: StyleProp<ViewStyle>; children: ReactNode }): ReactNode {
  const [at, setAt] = useState<ContextMenuPoint | null>(null);
  const unread = useContext(MarkUnreadContext);
  const words = text?.trim() ?? '';
  const copy: MenuItem[] = words === '' ? [] : [{ label: 'Copy', icon: 'copy', onSelect: () => { copyText(words).catch(logError('copy')); } }];
  const items: MenuItem[] = unread === null ? copy : [...copy, { label: 'Mark as unread', icon: 'mail', onSelect: unread }];
  return (
    <>
      <Frame open={items.length === 0 ? undefined : setAt} style={style}>{children}</Frame>
      {at === null ? null : <PointMenu at={at} items={items} onClose={() => { setAt(null); }} />}
    </>
  );
}
