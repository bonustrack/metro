import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { SortableHandle, SortableItem, SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SortMove } from '@stage-labs/kit/sortable';
import type { ChatFieldKind } from '@metro-labs/core/chat-tags';
import type { ChatListSection } from '../../lib/chat-groups.js';
import { changeChatView, useChatViewQuery } from '../../lib/chat-queries.js';
import { droppedSectionOrder } from '../../lib/chat-section-order.js';
import { logError } from '../../lib/log.js';
import { queryError } from '../../lib/queries.js';

export const SECTION_GAP = 10;

const SECTION_LIST = 'chat-sections';
const FAILED_SHOWN_MS = 8_000;

const styles = StyleSheet.create({ item: { paddingBottom: SECTION_GAP }, handle: { flexGrow: 1, flexShrink: 1, minWidth: 0 } });

export function useFailedOrder(): [string | null, (reason: string | null) => void] {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (failed === null) return undefined;
    const timer = setTimeout(() => { setFailed(null); }, FAILED_SHOWN_MS);
    return () => { clearTimeout(timer); };
  }, [failed]);
  return [failed, setFailed];
}

interface SectionListProps {
  by: ChatFieldKind;
  sections: readonly ChatListSection[];
  onFailed: (reason: string | null) => void;
  children: ReactNode;
}

export function SectionList({ by, sections, onFailed, children }: SectionListProps): ReactNode {
  const client = useQueryClient();
  const view = useChatViewQuery().data;
  const onMove = (move: SortMove): void => {
    if (view === undefined) return;
    const order = droppedSectionOrder(view.sections[by], sections.map((section) => ({ id: section.id, key: section.group ?? null })), move);
    if (order === null) return;
    onFailed(null);
    changeChatView(client, { ...view, sections: { ...view.sections, [by]: order } }).catch((err: unknown) => {
      logError('chat section order')(err);
      onFailed(queryError(err, 'metro.box did not answer.'));
    });
  };
  return (
    <SortableScope>
      <SortableList listId={SECTION_LIST} itemIds={sections.map((section) => section.id)} indicator="shift" keyboard={false} touchAction="pan-y" onMove={onMove}>
        {children}
      </SortableList>
    </SortableScope>
  );
}

export function SectionItem({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <SortableItem listId={SECTION_LIST} itemId={id} handle style={styles.item}>
      {({ dragging }) => <Column background={dragging ? palette.border : undefined}>{children}</Column>}
    </SortableItem>
  );
}

export const sectionHandle = (node: ReactElement): ReactNode => <SortableHandle style={styles.handle}>{node}</SortableHandle>;

export function SectionGap({ children }: { children: ReactNode }): ReactNode {
  return <Column padding={{ bottom: SECTION_GAP }}>{children}</Column>;
}
