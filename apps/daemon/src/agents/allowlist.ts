import { normalizeSenderList } from '@metro-labs/http/sender-list';

export function normalizeAllowlist(raw: unknown): string[] {
  const list = normalizeSenderList(raw);
  return list.length === 0 ? ['*'] : list;
}
