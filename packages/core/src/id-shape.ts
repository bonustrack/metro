export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{10}$/;

export function parseId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return ID_RE.test(raw) ? raw : null;
}
