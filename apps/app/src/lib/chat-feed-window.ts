export const FIRST_ROWS = 30;
export const MORE_ROWS = 30;

interface Keyed {
  key: string | null;
}

const newestFrom = (rows: readonly Keyed[]): number => Math.max(0, rows.length - FIRST_ROWS);

export const newestFirst = (rows: readonly Keyed[]): string | null => rows[newestFrom(rows)]?.key ?? null;

export function shownFrom(rows: readonly Keyed[], first: string | null): number {
  const at = first === null ? -1 : rows.findIndex((row) => row.key === first);
  return at === -1 ? newestFrom(rows) : at;
}

export const earlierFirst = (rows: readonly Keyed[], from: number): string | null => rows[Math.max(0, from - MORE_ROWS)]?.key ?? null;

const BEFORE_REACH = 10;

export function firstFor(rows: readonly Keyed[], first: string | null, reach: string | null): string | null {
  const at = reach === null ? -1 : rows.findIndex((row) => row.key === reach);
  return at === -1 || at >= shownFrom(rows, first) ? first : rows[Math.max(0, at - BEFORE_REACH)]?.key ?? null;
}
