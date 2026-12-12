import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { SortableItem, SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { movedItems, type SortMove } from '@stage-labs/kit/sortable';
import { orderPinnedChats } from '@metro-labs/client/api/chats';
import { movePinned, refreshChats } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';

const PIN_LIST = 'chat-pins';

export function PinList({ ids, children }: { ids: readonly string[]; children: ReactNode }): ReactNode {
  const client = useQueryClient();
  const onMove = (move: SortMove): void => {
    const order = movedItems(ids, null, move.fromIndex, move.toIndex).source;
    if (order.join() === ids.join()) return;
    movePinned(client, order)
      .then(() => orderPinnedChats(order))
      .catch((err: unknown) => {
        logError('chat pin order')(err);
        refreshChats(client).catch(logError('chats'));
      });
  };
  return (
    <SortableScope>
      <SortableList listId={PIN_LIST} itemIds={ids} indicator="shift" keyboard={false} touchAction="pan-y" onMove={onMove}>
        {children}
      </SortableList>
    </SortableScope>
  );
}

export function PinItem({ id, onHold, children }: { id: string; onHold: (point: ContextMenuPoint) => void; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <SortableItem listId={PIN_LIST} itemId={id} onHold={onHold}>
      {({ dragging }) => <Column background={dragging ? palette.border : undefined}>{children}</Column>}
    </SortableItem>
  );
}
