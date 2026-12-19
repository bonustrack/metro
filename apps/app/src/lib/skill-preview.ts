import { parseDocument, stringify } from 'yaml';
import { isRecord } from '@metro-labs/core/is-record';

export interface MetaRow {
  key: string;
  value: string;
}

export type SkillDoc = { kind: 'plain'; body: string } | { kind: 'meta'; rows: MetaRow[]; body: string } | { kind: 'broken'; raw: string; body: string };

export type SkillView = 'preview' | 'source';

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const MARKDOWN = /\.(?:md|markdown)$/i;
const OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const EMPTY = 'Empty';

export const isMarkdown = (path: string): boolean => MARKDOWN.test(path);

export const staysInSkill = (href: string): boolean => !OUTSIDE.test(href);

export const viewTabs = (editable: boolean): { value: SkillView; label: string }[] => [
  { value: 'preview', label: 'Preview' },
  { value: 'source', label: editable ? 'Edit' : 'Source' },
];

function metaOf(raw: string): Record<string, unknown> | null {
  const doc = parseDocument(raw);
  if (doc.errors.length > 0) return null;
  try {
    const meta: unknown = doc.toJS();
    return isRecord(meta) ? meta : null;
  } catch {
    return null;
  }
}

const isScalar = (value: unknown): boolean => value === null || typeof value !== 'object';

function scalarWords(value: unknown): string | null {
  if (value === null || value === undefined) return EMPTY;
  if (typeof value === 'string') return value.trim() === '' ? EMPTY : value.replace(/\s+$/, '');
  return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint' ? String(value) : null;
}

function valueWords(value: unknown): string {
  const scalar = scalarWords(value);
  if (scalar !== null) return scalar;
  if (Array.isArray(value) && value.every(isScalar)) return value.length === 0 ? EMPTY : value.map((item) => valueWords(item)).join(', ');
  return stringify(value).trimEnd();
}

export function skillDoc(text: string): SkillDoc {
  const match = FRONT_MATTER.exec(text);
  if (match === null) return { kind: 'plain', body: text };
  const raw = match[1] ?? '';
  const body = text.slice(match[0].length);
  const meta = metaOf(raw);
  if (meta === null) return { kind: 'broken', raw, body };
  return { kind: 'meta', rows: Object.entries(meta).map(([key, value]) => ({ key, value: valueWords(value) })), body };
}
