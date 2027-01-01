import { createContext, type ReactNode, useContext, useState } from 'react';
import { Platform, Pressable, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { PointMenu, type MenuItem } from '../Dropdown.js';
import { isOutgoing } from '../../lib/chat-outbox.js';
import { copyText } from '../../lib/clipboard.js';
import { heldSteps } from '../../lib/held-steps.js';
import { lightHaptic } from '../../lib/haptic.js';
import { logError } from '../../lib/log.js';
import { messageLink } from '../../lib/message-link.js';
import { browserMenuWins, noteSelection, selectionAtPress } from '../../lib/message-menu.js';
import { hoverColor } from '../../lib/theme.js';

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

const LIT_ROOM = 8;

const litStyle = (color: string): ViewStyle => ({ backgroundColor: color, borderRadius: LIT_ROOM, boxShadow: `0 0 0 ${String(LIT_ROOM)}px ${color}` });

export const MarkUnreadContext = createContext<(() => void) | null>(null);
export const ReportContext = createContext<((message: string) => void) | null>(null);
export const ReplyToContext = createContext<((message: string) => void) | null>(null);
export const MessageLinkContext = createContext<{ chat: string; lit: string | null } | null>(null);

function useMessageLink(message: string): { link: MenuItem[]; lit: ViewStyle | null } {
  const links = useContext(MessageLinkContext);
  const palette = useKitPalette();
  const link: MenuItem[] = links === null || isOutgoing(message) ? [] : [{ label: 'Copy message link', icon: 'link', onSelect: () => { copyText(messageLink(links.chat, message)).catch(logError('copy')); } }];
  return { link, lit: links?.lit === message ? litStyle(hoverColor(palette)) : null };
}

function useReplyTo(message: string, reply: boolean): MenuItem[] {
  const to = useContext(ReplyToContext);
  return to === null || !reply ? [] : [{ label: 'Reply', icon: 'chat', onSelect: () => { to(message); } }];
}

function heldItems(message: string): { edit: MenuItem[]; remove: MenuItem[] } {
  const held = heldSteps(message);
  return {
    edit: held?.steps.includes('edit') === true ? [{ label: 'Edit', icon: 'pencil', onSelect: () => { held.run('edit'); } }] : [],
    remove: held?.steps.includes('delete') === true ? [{ label: 'Delete', icon: 'trash', danger: true, separated: true, onSelect: () => { held.run('delete'); } }] : [],
  };
}

interface MessageMenuProps {
  message: string;
  text: string | null;
  reply?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

export function MessageMenu({ message, text, reply, style, children }: MessageMenuProps): ReactNode {
  const [at, setAt] = useState<ContextMenuPoint | null>(null);
  const unread = useContext(MarkUnreadContext);
  const report = useContext(ReportContext);
  const answer = useReplyTo(message, reply === true);
  const { link, lit } = useMessageLink(message);
  const words = text?.trim() ?? '';
  const copy: MenuItem[] = words === '' ? [] : [{ label: 'Copy', icon: 'copy', onSelect: () => { copyText(words).catch(logError('copy')); } }];
  const mark: MenuItem[] = unread === null ? [] : [{ label: 'Mark as unread', icon: 'mail', onSelect: unread }];
  const flag: MenuItem[] = report === null || reply !== true || words === '' ? [] : [{ label: 'Report', icon: 'flag', onSelect: () => { report(message); } }];
  const { edit, remove } = heldItems(message);
  const items = [...answer, ...edit, ...copy, ...link, ...mark, ...flag, ...remove];
  return (
    <>
      <Frame open={items.length === 0 ? undefined : setAt} style={[style, lit]}>{children}</Frame>
      {at === null ? null : <PointMenu at={at} items={items} onClose={() => { setAt(null); }} />}
    </>
  );
}
