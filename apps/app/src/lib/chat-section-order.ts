import { moveAnchor, type SortMove } from '@stage-labs/kit/sortable';
import { SECTION_ORDER_MAX, type ChatSectionKey } from '@metro-labs/core/chat-tags';

export function sectionOrderWith(saved: readonly ChatSectionKey[], shown: readonly ChatSectionKey[]): ChatSectionKey[] {
  const full = [...saved, ...shown.filter((key) => key !== null && !saved.includes(key))];
  return full.includes(null) ? full : [...full, null];
}

export function orderedSections<T>(sections: readonly T[], keyOf: (section: T) => ChatSectionKey, saved: readonly ChatSectionKey[]): T[] {
  const full = sectionOrderWith(saved, sections.map(keyOf));
  const rank = new Map(full.map((key, at) => [key, at]));
  return [...sections].sort((a, b) => (rank.get(keyOf(a)) ?? full.length) - (rank.get(keyOf(b)) ?? full.length));
}

function capped(order: ChatSectionKey[], shown: readonly ChatSectionKey[]): ChatSectionKey[] {
  if (order.length <= SECTION_ORDER_MAX) return order;
  const hidden = order.filter((key) => !shown.includes(key));
  const room = Math.max(0, SECTION_ORDER_MAX - (order.length - hidden.length));
  const kept = new Set([...shown, ...hidden.slice(0, room)]);
  return order.filter((key) => kept.has(key)).slice(0, SECTION_ORDER_MAX);
}

export function movedSectionOrder(saved: readonly ChatSectionKey[], shown: readonly ChatSectionKey[], key: ChatSectionKey, target: ChatSectionKey): ChatSectionKey[] {
  if (key === target || !shown.includes(key) || !shown.includes(target)) return [...saved];
  const full = sectionOrderWith(saved, shown);
  const next = full.filter((item) => item !== key);
  next.splice(full.indexOf(target), 0, key);
  return capped(next, shown);
}

interface DragSection {
  id: string;
  key: ChatSectionKey;
}

export function droppedSectionOrder(saved: readonly ChatSectionKey[], sections: readonly DragSection[], move: SortMove): ChatSectionKey[] | null {
  const anchor = moveAnchor(move);
  const moved = sections.find((section) => section.id === move.itemId);
  const target = sections.find((section) => section.id === anchor);
  if (moved === undefined || target === undefined) return null;
  const next = movedSectionOrder(saved, sections.map((section) => section.key), moved.key, target.key);
  return next.length === saved.length && next.every((key, at) => key === saved[at]) ? null : next;
}
