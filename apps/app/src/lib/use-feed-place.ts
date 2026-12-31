import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { saveChatPlace, type ChatMessage, type ChatPlace } from '@metro-labs/client/api/chats';
import { nearPlace, type FeedPlace, type RowPlace } from './chat-place.js';
import { putChatPlace } from './chat-queries.js';
import { logError } from './log.js';

const SAVE_MS = 1000;

interface Job {
  chat: string;
  place: ChatPlace | null;
}

interface Sync {
  own: ChatPlace | null;
  job: Job | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  saving: number;
}

export const END_PLACE: FeedPlace = { reach: { row: null, turn: 0 }, marks: new Map(), note: () => undefined };

const marksOf = (messages: readonly ChatMessage[], keyOf: (id: string) => string): ReadonlyMap<string, string> => new Map(messages.map((message) => [keyOf(message.id), message.id]));

export function useHeldPlace(messages: readonly ChatMessage[], keyOf: (id: string) => string): FeedPlace {
  const [row, note] = useState<RowPlace | null>(null);
  const marks = useMemo(() => marksOf(messages, keyOf), [messages, keyOf]);
  return useMemo(() => ({ reach: { row, turn: 0 }, marks, note }), [row, marks]);
}

interface Aim {
  chat: string;
  place: ChatPlace | null;
  turn: number;
}

export function useFeedPlace(chat: string, served: ChatPlace | null, messages: readonly ChatMessage[], keyOf: (id: string) => string): FeedPlace & { jump: (message: string) => void } {
  const client = useQueryClient();
  const sync = useRef<Sync>({ own: served, job: null, timer: undefined, saving: 0 }).current;
  const [aim, setAim] = useState<Aim>({ chat, place: served, turn: 0 });
  if (aim.chat !== chat) {
    sync.own = served;
    setAim({ chat, place: served, turn: aim.turn + 1 });
  }
  const marks = useMemo(() => marksOf(messages, keyOf), [messages, keyOf]);
  const latest = useRef({ marks, served });
  latest.current = { marks, served };
  const flush = useCallback(() => {
    const job = sync.job;
    if (job === null) return;
    sync.job = null;
    clearTimeout(sync.timer);
    sync.saving += 1;
    putChatPlace(client, job.chat, job.place)
      .then(() => saveChatPlace(job.chat, job.place))
      .then(() => putChatPlace(client, job.chat, job.place))
      .catch(logError('chats: where this chat is read could not be saved'))
      .finally(() => { sync.saving -= 1; });
  }, [client, sync]);
  useEffect(() => flush, [chat, flush]);
  const servedKey = served === null ? '' : `${served.message}:${String(served.part)}`;
  useEffect(() => {
    const place = latest.current.served;
    if (sync.job !== null || sync.saving > 0 || nearPlace(place, sync.own)) return;
    sync.own = place;
    setAim((now) => ({ chat, place, turn: now.turn + 1 }));
  }, [chat, servedKey, sync]);
  const note = useCallback((row: RowPlace | null) => {
    const message = row === null ? null : latest.current.marks.get(row.key);
    if (message === undefined) return;
    const place = row === null || message === null ? null : { message, part: row.part };
    if (nearPlace(place, sync.own)) return;
    sync.own = place;
    sync.job = { chat, place };
    clearTimeout(sync.timer);
    sync.timer = setTimeout(flush, SAVE_MS);
    setAim((now) => (now.chat === chat ? { ...now, place } : now));
  }, [chat, flush, sync]);
  const { place, turn } = aim.chat === chat ? aim : { place: served, turn: aim.turn + 1 };
  const key = place === null || !messages.some((message) => message.id === place.message) ? null : keyOf(place.message);
  const part = place?.part ?? 0;
  const reach = useMemo(() => ({ row: key === null ? null : { key, part }, turn }), [key, part, turn]);
  const jump = useCallback((message: string) => {
    setAim((now) => ({ chat, place: { message, part: 0 }, turn: now.turn + 1 }));
  }, [chat]);
  return useMemo(() => ({ reach, marks, note, jump }), [reach, marks, note, jump]);
}
