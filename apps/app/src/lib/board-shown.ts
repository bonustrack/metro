import { useEffect } from 'react';
import { currentOrganization } from '@metro-labs/client/auth/org-route';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { isBoard } from './chat-board.js';
import { useChatViewQuery } from './chat-queries.js';

const KEY = 'metro.chats.board';

const keyOf = (): string => `${KEY}:${currentOrganization() ?? 'none'}`;

export function useBoardShown(): boolean {
  const view = useChatViewQuery().data;
  const saved = view === undefined ? null : isBoard(view);
  useEffect(() => {
    if (saved !== null) writeItem(keyOf(), saved ? '1' : null);
  }, [saved]);
  return saved ?? readItem(keyOf()) === '1';
}
