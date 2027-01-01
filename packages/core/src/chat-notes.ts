import { isRecord } from './is-record.js';

export const NOTES_TOOL = 'chat_notes';
export const NOTES_MAX = 60_000;

export type NotesChange = { kind: 'read' } | { kind: 'add'; text: string } | { kind: 'write'; text: string; revision: number };

const filled = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const revisionOf = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);

export function notesChangeOf(raw: unknown): NotesChange | null {
  const input = isRecord(raw) ? raw : {};
  const adds = input.add !== undefined;
  if (!adds && input.text === undefined) return { kind: 'read' };
  if (adds) {
    const text = filled(input.add);
    return text === null || input.text !== undefined ? null : { kind: 'add', text };
  }
  const revision = revisionOf(input.revision);
  return typeof input.text !== 'string' || revision === null ? null : { kind: 'write', text: input.text.trim(), revision };
}
