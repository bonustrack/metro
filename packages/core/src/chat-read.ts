export interface ChatReadPart<M> {
  from: number;
  after: number;
  total: number;
  messages: readonly M[];
}

const rising = (messages: readonly { seq: number }[]): boolean => messages.every((m, index) => index === 0 || (messages[index - 1]?.seq ?? m.seq) < m.seq);

export function mergeChatMessages<M extends { id: string; seq: number }>(held: readonly M[], part: ChatReadPart<M>): M[] | null {
  const changed = new Map(part.messages.filter((m) => m.seq <= part.after).map((m) => [m.id, m]));
  const kept = held.filter((m) => m.seq >= part.from && m.seq <= part.after);
  const replaced = kept.filter((m) => changed.get(m.id)?.seq === m.seq).length;
  const merged = [...kept.map((m) => changed.get(m.id) ?? m), ...part.messages.filter((m) => m.seq > part.after)];
  return replaced === changed.size && merged.length === part.total && rising(merged) && new Set(merged.map((m) => m.id)).size === merged.length ? merged : null;
}
