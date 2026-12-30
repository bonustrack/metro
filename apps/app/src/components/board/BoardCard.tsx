import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { SortableItem } from '@stage-labs/kit/react-native/sortable';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BLOCK_RADIUS_DEFAULT } from '@stage-labs/kit/tokens';
import type { Chat } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { type RowContext, useChatLine } from '../discussions/ChatLine.js';

const styles = StyleSheet.create({ card: { overflow: 'hidden', borderWidth: 1 } });

export function CardFrame({ lit = false, children }: { lit?: boolean; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return <Column background={palette.bg} radius={BLOCK_RADIUS_DEFAULT} style={[styles.card, { borderColor: lit ? palette.link : palette.bg }]}>{children}</Column>;
}

export function BoardCard({ chat, selected, row: context, onOpen }: { chat: Chat; selected: boolean; row: RowContext; onOpen: () => void }): ReactNode {
  const href = routeHash(selected ? { kind: 'chat-home' } : { kind: 'chat', id: chat.id });
  const { row, popups, lit, openMenu } = useChatLine({ chat, selected, row: context }, { href, onPress: onOpen });
  return (
    <>
      <SortableItem itemId={chat.id} disabled={chat.access === 'read'} onHold={openMenu}>
        <CardFrame lit={lit}>{row}</CardFrame>
      </SortableItem>
      {popups}
    </>
  );
}
