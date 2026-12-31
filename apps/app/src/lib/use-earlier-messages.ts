import { useCallback, useMemo, useState } from 'react';
import { fetchEarlierMessages, type ChatHistory } from '@metro-labs/client/api/chat-history';
import { currentOrganization, forOrganization } from '@metro-labs/client/auth/org-route';
import { withHistory } from './message-search.js';

export interface EarlierMessages {
  history: ChatHistory;
  more: boolean;
  error: Error | null;
  read: () => () => void;
  retry: () => void;
  hold: (earlier: ChatHistory) => void;
}

export function useEarlierMessages(chat: string, current: ChatHistory): EarlierMessages {
  const [earlier, hold] = useState<ChatHistory | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const history = useMemo(() => withHistory(earlier, current), [earlier, current]);
  const before = history.messages[0]?.seq ?? 1;
  const organization = currentOrganization();
  const read = useCallback(() => {
    const controller = new AbortController();
    const { signal } = controller;
    forOrganization(organization, () => fetchEarlierMessages(chat, before, signal))
      .then((page) => {
        if (signal.aborted) return;
        if (page.messages.length === 0) throw new Error('Earlier messages are not available.');
        hold((held) => held === null ? page : withHistory(page, held));
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setError(err instanceof Error ? err : new Error('Could not read earlier messages.'));
      });
    return () => { controller.abort(); };
  }, [chat, organization, before]);
  const retry = useCallback(() => { setError(null); }, []);
  return { history, more: before > 1, error, read, retry, hold };
}
