import { superseded } from '@metro-labs/core/model-family';
import { modelFamily } from '@metro-labs/client/api/providers';

interface FilterRow {
  id: string;
  name: string;
  selected: boolean;
  from: string | null;
}

export interface ModelFilters {
  family: string;
  latest: boolean;
  credit: boolean;
}

export interface HiddenModels {
  older: number;
  spent: number;
}

export const OTHER_FAMILY = 'Other';
export const FAVORITES_PLACE = 'favorites';
export const ALL_PLACE = 'all';

export const ALL_MODELS: ModelFilters = { family: '', latest: false, credit: false };

export const familyOf = (row: FilterRow): string => modelFamily(`${row.id} ${row.name}`);

const wordsOf = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function filterModels<T extends FilterRow>(rows: T[], query: string, filters: ModelFilters, spent: (row: T) => boolean): { matches: T[]; hidden: HiddenModels } {
  const words = wordsOf(query).split(' ');
  const empty = new Set(filters.credit ? rows.filter(spent) : []);
  const older = filters.latest ? superseded(rows.filter((row) => !empty.has(row))) : new Set<FilterRow>();
  const hidden = { older: 0, spent: 0 };
  const matches = rows.filter((row) => {
    if (filters.family !== '' && familyOf(row) !== filters.family) return false;
    const text = wordsOf(`${row.name} ${row.id} ${row.from ?? ''}`);
    if (!words.every((word) => text.includes(word))) return false;
    if (row.selected) return true;
    if (empty.has(row)) hidden.spent++;
    else if (older.has(row)) hidden.older++;
    else return true;
    return false;
  });
  return { matches, hidden };
}
