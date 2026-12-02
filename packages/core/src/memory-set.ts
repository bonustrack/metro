import { createHash } from 'node:crypto';

export interface MemorySetNote {
  path: string;
  sha256: string;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function memorySetHash(notes: readonly MemorySetNote[]): string {
  const rows = [...notes].sort((a, b) => byCode(a.path, b.path)).map((note) => [note.path, note.sha256]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
