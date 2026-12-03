import { createMemoryNote, fetchAgentMemory, saveMemoryNote, type MemoryNote } from '../api/agent-memory.js';
import { HttpError } from '../api/client.js';
import type { PackedMemory } from './pack.js';

export interface RefusedNote {
  path: string;
  reason: string;
}

export interface MemoryLanded {
  written: number;
  skipped: number;
  refused: RefusedNote[];
}

type Mode = 'append' | 'overwrite';

const refusedByMetro = (err: unknown): err is HttpError => err instanceof HttpError && err.status >= 400 && err.status < 500 && err.status !== 401;

export async function memoryMoved(agent: string): Promise<boolean> {
  return (await fetchAgentMemory(agent)).moved;
}

async function landOne(agent: string, file: PackedMemory, held: MemoryNote | undefined): Promise<MemoryNote> {
  return held === undefined ? createMemoryNote(agent, file.name, file.text) : saveMemoryNote(agent, held.id, held.revision, file.text);
}

const otherProject = (project: string): string => `This note is from another Claude project (${project}); only the agent's own memory is kept by Metro.`;
const NO_HOME = "The agent's server did not say which memory moved to Metro, so nothing was imported.";

export async function applyMovedMemory(agent: string, files: readonly PackedMemory[], mode: Mode, home: string | null): Promise<MemoryLanded> {
  const landed: MemoryLanded = { written: 0, skipped: 0, refused: [] };
  const own = files.filter((file) => file.project === home);
  for (const file of files) if (file.project !== home) landed.refused.push({ path: file.name, reason: home === null ? NO_HOME : otherProject(file.project) });
  if (own.length === 0) return landed;
  const memory = await fetchAgentMemory(agent);
  const live = new Map(memory.notes.filter((note) => !note.deleted).map((note) => [note.path, note]));
  for (const file of own) {
    const held = live.get(file.name);
    if (held !== undefined && mode === 'append') {
      landed.skipped += 1;
      continue;
    }
    try {
      const note = await landOne(agent, file, held);
      live.set(note.path, note);
      landed.written += 1;
    } catch (err) {
      if (!refusedByMetro(err)) throw err;
      landed.refused.push({ path: file.name, reason: err.message });
    }
  }
  return landed;
}

export function refusedNotesWords(refused: readonly RefusedNote[]): string | null {
  if (refused.length === 0) return null;
  return `Memory notes not imported: ${refused.map((note) => `${note.path} (${note.reason.replace(/\.$/, '')})`).join('; ')}.`;
}
