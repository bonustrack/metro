import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MEMORY_COPY_ENV = 'METRO_MEMORY_COPY';
const INDEX = 'MEMORY.md';
const INDEX_LINES = 200;
const INDEX_CHARS = 25_000;

export const MEMORY_RULES = (dir: string): string => `# Memory
Metro keeps your long-term memory. A read-only copy of it is in ${dir}: read it with Read, Grep and Glob. That folder belongs to Metro, so Write, Edit and the shell cannot change it.
- Save and change memory only with Metro's memory tools: mcp__metro__memory_write (the whole text of a note), mcp__metro__memory_edit (replace exact text in a note), mcp__metro__memory_delete and mcp__metro__memory_move. Paths are relative to that folder, like knowledge/facts/topic.md. A change is in the folder as soon as the tool answers.
- MEMORY.md in that folder is the index: one short line per note. Update it when you add, move or delete a note. The memory skill has the layout and the rules: load it with mcp__metro__skill {"name": "memory"}.`;

const readIndex = (dir: string): string | null => {
  try {
    return readFileSync(join(dir, INDEX), 'utf8');
  } catch {
    return null;
  }
};

function clipped(text: string): string {
  const lines = text.split('\n');
  const kept = lines.slice(0, INDEX_LINES).join('\n');
  const cut = kept.length > INDEX_CHARS ? kept.slice(0, INDEX_CHARS) : kept;
  return cut.length < text.length ? `${cut}\n[MEMORY.md goes on: read the rest of the file.]` : cut;
}

const neutral = (text: string): string => text.replace(/<\/memory-index>/gi, '<\\/memory-index>');

export const NO_MEMORY = `# Memory
Metro has not set up your long-term memory on this agent yet, so you have none for now: save nothing and say so if asked. Once it has, Metro's memory tools (mcp__metro__memory_*) appear and the memory skill says how to use them.`;

export function memorySection(dir: string | null, read: (dir: string) => string | null = readIndex): string {
  if (dir === null) return NO_MEMORY;
  const index = read(dir);
  const shown = index === null ? 'MEMORY.md does not exist yet.' : `MEMORY.md when this session started (read the file for the current one):\n<memory-index>\n${neutral(clipped(index))}\n</memory-index>`;
  return `${MEMORY_RULES(dir)}\n${shown}`;
}

export const AUTO_MEMORY_OFF: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };

export const memoryDirectories = (dir: string | null): string[] => (dir === null ? [] : [dir]);

export function appended(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null && part !== '').join('\n\n');
}
