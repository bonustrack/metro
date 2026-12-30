import { savedChatBoard, savedChatFilters, savedSectionOrders, tagKey, type ChatFilter, type ChatListView, type ChatSectionKey, type ChatTagKind } from './chat-tags.js';
import { isRecord } from './is-record.js';

function replaced<T>(list: readonly T[], isOne: (item: T, name: string) => boolean, from: string, to: string | null, put: (item: T) => T): T[] | null {
  if (!list.some((item) => isOne(item, from))) return null;
  return list.filter((item) => isOne(item, from) || to === null || !isOne(item, to)).flatMap((item) => (!isOne(item, from) ? [item] : to === null ? [] : [put(item)]));
}

const orderWith = (order: readonly ChatSectionKey[], from: string, to: string | null): ChatSectionKey[] | null =>
  replaced(order, (key, name) => key !== null && tagKey(key) === tagKey(name), from, to, () => tagKey(to ?? ''));

const filtersWith = (filters: readonly ChatFilter[] | undefined, kind: ChatTagKind, from: string, to: string | null): ChatFilter[] | null =>
  replaced(filters ?? [], (one, name) => one.field === kind && tagKey(one.value) === tagKey(name), from, to, (one) => ({ ...one, value: to ?? '' }));

export function chatViewWithTag(view: ChatListView, kind: ChatTagKind, from: string, to: string | null): ChatListView {
  const order = orderWith(view.sections[kind] ?? [], from, to);
  const filters = filtersWith(view.filters, kind, from, to);
  const onBoard = filtersWith(view.board?.filters, kind, from, to);
  return {
    ...view,
    ...(order === null ? {} : { sections: { ...view.sections, [kind]: order } }),
    ...(filters === null ? {} : { filters }),
    ...(view.board === undefined || onBoard === null ? {} : { board: { ...view.board, filters: onBoard } }),
  };
}

function parsedText(raw: string | null): unknown {
  try {
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function viewWithTag(raw: string | null, kind: ChatTagKind, from: string, to: string | null): string | null {
  const saved = parsedText(raw);
  if (!isRecord(saved)) return null;
  const { board } = savedChatBoard(saved);
  const order = orderWith(savedSectionOrders(saved)[kind] ?? [], from, to);
  const filters = filtersWith(savedChatFilters(saved).filters, kind, from, to);
  const onBoard = filtersWith(board?.filters, kind, from, to);
  if (order === null && filters === null && onBoard === null) return null;
  return JSON.stringify({ ...saved, ...(order === null ? {} : { [kind]: order }), ...(filters === null ? {} : { filters }), ...(onBoard === null ? {} : { board: { ...board, filters: onBoard } }) });
}
