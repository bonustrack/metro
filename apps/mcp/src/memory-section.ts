import { MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { neutral } from './memory-text.js';
import { openNote, type MemoryScope } from './memory-view.js';

const INDEX_LINES = 200;
const INDEX_CHARS = 25_000;

export const MEMORY_RULES = `# Memory
Metro keeps your long-term memory on metro.box: Markdown notes under /memories, read and changed only with Metro's memory tool (mcp__metro__memory). Every version of a note is kept.
- view reads a note or lists a folder, search finds the notes that hold some words, and create, str_replace, insert, delete and rename change notes. Workers read and search; the main thread may view a note it needs for a reply and leaves searches and long notes to a worker.
- /memories/MEMORY.md is the index: one short line per note. Update it when you add, move or delete a note. The memory skill has the layout and the rules: load it with mcp__metro__skill {"name": "memory"}.`;

export const NO_MEMORY = `# Memory
Metro has not set up your long-term memory on this agent yet, so you have none for now: save nothing and say so if asked. Once it has, the memory tool (mcp__metro__memory) works and the memory skill says how to use it.`;

function clipped(text: string): string {
  const kept = text.split('\n').slice(0, INDEX_LINES).join('\n');
  const cut = kept.length > INDEX_CHARS ? kept.slice(0, INDEX_CHARS) : kept;
  return cut.length < text.length ? `${cut}\n[MEMORY.md goes on: view /memories/MEMORY.md for the rest.]` : cut;
}

export async function memorySection(scope: MemoryScope): Promise<string> {
  if (!(await scope.memory.isSetUp(scope.owner, scope.agent))) return NO_MEMORY;
  const index = await openNote(scope, MEMORY_INDEX);
  if (index === null) return `${MEMORY_RULES}\nMEMORY.md does not exist yet.`;
  scope.memory.counts.note(scope.owner, scope.agent, index.id);
  return `${MEMORY_RULES}\nMEMORY.md when this session started (view /memories/MEMORY.md for the current one):\n<memory-index>\n${neutral(clipped(index.text))}\n</memory-index>`;
}
