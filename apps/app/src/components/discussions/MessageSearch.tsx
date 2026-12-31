import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { type ScrollView, StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { List } from '@stage-labs/kit/react-native/list';
import { Text } from '@stage-labs/kit/react-native/text';
import { fetchEarlierMessages, type ChatHistory } from '@metro-labs/client/api/chat-history';
import { personName, type ChatMessage } from '@metro-labs/client/api/chats';
import { currentOrganization, forOrganization } from '@metro-labs/client/auth/org-route';
import { dayTimeOf, personOf } from '../../lib/chat-words.js';
import { moveCursor, tokensOf } from '../../lib/jump.js';
import { useIsNarrow } from '../../lib/media.js';
import { messageMatches, withHistory, type MessageMatch } from '../../lib/message-search.js';
import { queryError } from '../../lib/queries.js';
import { Modal } from '../Modal.js';
import { SearchField } from '../jump/Jump.js';
import { JumpOption } from '../jump/JumpList.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Marked } from '../ui/Marked.js';

const BATCH = 20;
const ROW_HEIGHT = 72;
const styles = StyleSheet.create({ results: { maxHeight: 420 } });

interface Props {
  chat: string;
  agent: string;
  current: ChatHistory;
  onPick: (message: string, history: ChatHistory) => void;
  onClose: () => void;
}

function useResults(chat: string, current: ChatHistory, query: string, limit: number) {
  const [earlier, setEarlier] = useState<ChatHistory | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const history = useMemo(() => withHistory(earlier, current), [earlier, current]);
  const matches = useMemo(() => messageMatches(history.messages, query, limit + 1), [history.messages, query, limit]);
  const before = history.messages[0]?.seq ?? 1;
  const active = tokensOf(query).length > 0;
  const more = matches.length > limit;
  const pending = active && !more && before > 1;
  const loading = pending && error === null;
  const organization = currentOrganization();
  useEffect(() => {
    if (!loading) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    forOrganization(organization, () => fetchEarlierMessages(chat, before, signal))
      .then((page) => {
        if (signal.aborted) return;
        if (page.messages.length === 0) throw new Error('Earlier messages are not available.');
        setEarlier((held) => held === null ? page : withHistory(page, held));
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setError(err instanceof Error ? err : new Error('Could not read earlier messages.'));
      });
    return () => { controller.abort(); };
  }, [chat, organization, before, loading]);
  const empty = active && !pending && matches.length === 0;
  return { history, items: matches.slice(0, limit), more, loading, empty, error: pending ? error : null, retry: () => { setError(null); } };
}

function author(message: ChatMessage, people: ChatHistory['people'], agent: string): string {
  return message.role === 'assistant' || message.via !== undefined ? agent : personName(personOf(people, message.author));
}

export function MessageSearch({ chat, agent, current, onPick, onClose }: Props): ReactNode {
  const sheet = useIsNarrow();
  const list = useRef<ScrollView>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [limit, setLimit] = useState(BATCH);
  const { history, items, more, loading, empty, error, retry } = useResults(chat, current, query, limit);
  const change = (next: string): void => {
    setQuery(next);
    setCursor(0);
    setLimit(BATCH);
    list.current?.scrollTo({ y: 0, animated: false });
  };
  const move = (by: number): void => {
    const next = moveCursor(cursor, by, items.length);
    setCursor(next);
    list.current?.scrollTo({ y: Math.max(0, next - 1) * ROW_HEIGHT, animated: false });
  };
  const pick = (item: MessageMatch | undefined): void => {
    if (item !== undefined) onPick(item.message.id, history);
  };
  return (
    <Modal open onClose={onClose} side={sheet ? 'bottom' : 'center'} title="Search in this chat">
      <SearchField query={query} sheet={sheet} placeholder="Search messages" onClose={onClose} onQuery={change} onMove={move} onEnter={() => { pick(items[cursor]); }} />
      <List ref={list} style={styles.results} keyboardShouldPersistTaps="handled">
        {items.map((item, at) => {
          const { message, snippet } = item;
          const label = `${author(message, history.people, agent)} · ${dayTimeOf(message.at, Date.now())}`;
          return (
            <JumpOption key={message.id} label={`${label}, ${snippet}`} active={!sheet && at === cursor} busy={false} hints={!sheet} onHover={() => { setCursor(at); }} onPick={() => { pick(item); }}>
              <Column weight={1} minWidth={0} height={ROW_HEIGHT - 24} justify="center" gap={2}>
                <Text size="sm" color="secondary" numberOfLines={1}>{label}</Text>
                <Text size="md" numberOfLines={1}><Marked text={snippet} query={query} /></Text>
              </Column>
            </JumpOption>
          );
        })}
        {more ? <Button color="secondary" size="sm" label="Show more" onPress={() => { setLimit(limit + BATCH); }} /> : null}
        {loading ? <Text size="md" color="secondary">Searching earlier messages…</Text> : null}
        {error === null ? null : <ErrorState title="Could not search earlier messages" text={queryError(error, 'metro.box did not answer.')} onRetry={retry} />}
        {empty ? <Text size="md" color="secondary">No messages found. Try different words.</Text> : null}
      </List>
    </Modal>
  );
}
