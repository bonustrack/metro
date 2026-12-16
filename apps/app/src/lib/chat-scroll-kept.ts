const KEPT_MAX = 100;

const kept = new Map<string, number>();

export function keepScroll(view: string, top: number | null): void {
  kept.delete(view);
  if (top === null) return;
  kept.set(view, top);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_MAX && oldest.done !== true) kept.delete(oldest.value);
}

export const keptScroll = (view: string): number | null => kept.get(view) ?? null;

export const chatView = (chat: string, worker?: string | null): string => (worker === undefined || worker === null ? chat : `${chat}/${worker}`);
