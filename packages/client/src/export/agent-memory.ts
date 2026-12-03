import { createMemoryNote, fetchAgentMemory, fetchMemoryNote, saveMemoryNote, type AgentMemory, type MemoryNote } from '../api/agent-memory.js';
import { AuthError, HttpError } from '../api/client.js';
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

export const AGENT_NOTES = 'metro';

const refusedByMetro = (err: unknown): err is HttpError => err instanceof HttpError && err.status >= 400 && err.status < 500 && err.status !== 401;

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

export async function gatherAgentMemory(agent: string): Promise<PackedMemory[]> {
  const memory = await fetchAgentMemory(agent);
  const out: PackedMemory[] = [];
  for (const note of memory.notes) {
    if (note.deleted) continue;
    const { text } = await fetchMemoryNote(agent, note.id);
    const at = iso(note.updatedAt);
    if (text !== null) out.push({ project: AGENT_NOTES, name: note.path, text, ...(at === null ? {} : { modifiedAt: at }) });
  }
  return out;
}

async function landOne(agent: string, file: PackedMemory, held: MemoryNote | undefined): Promise<MemoryNote> {
  return held === undefined ? createMemoryNote(agent, file.name, file.text) : saveMemoryNote(agent, held.id, held.revision, file.text);
}

const otherProject = (project: string): string => `This note is from another Claude project (${project}); only the agent's own memory is kept by Metro.`;
const NO_HOME = "The agent's server did not say which memory moved to Metro, so nothing was imported.";
export const NOT_SET_UP = "Metro has not set up this agent's memory yet, so nothing was imported. It does once the agent's server is linked to the organization and up to date.";

const refuseAll = (files: readonly PackedMemory[], reason: string): MemoryLanded => ({ written: 0, skipped: 0, refused: files.map((file) => ({ path: file.name, reason })) });

const fromOlderFile = (files: readonly PackedMemory[]): boolean => files.some((file) => file.project !== AGENT_NOTES);

function said(err: unknown): string {
  if (err instanceof AuthError) throw err;
  return (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
}

interface Home {
  project: string | null;
  unknown: string;
}

async function homeOf(files: readonly PackedMemory[], home: () => Promise<string | null>): Promise<Home> {
  if (!fromOlderFile(files)) return { project: null, unknown: NO_HOME };
  try {
    return { project: await home(), unknown: NO_HOME };
  } catch (err) {
    return { project: null, unknown: `The agent's server did not answer (${said(err)}), so Metro could not tell whether this note is the agent's and did not import it.` };
  }
}

export async function landAgentMemory(agent: string, files: readonly PackedMemory[], mode: Mode, home: () => Promise<string | null>): Promise<MemoryLanded> {
  if (files.length === 0) return { written: 0, skipped: 0, refused: [] };
  let memory: AgentMemory;
  try {
    memory = await fetchAgentMemory(agent);
  } catch (err) {
    return refuseAll(files, `Metro did not answer (${said(err)}), so no note was imported.`);
  }
  if (!memory.moved) return refuseAll(files, NOT_SET_UP);
  return applyMovedMemory(agent, files, mode, await homeOf(files, home), memory.notes);
}

async function applyMovedMemory(agent: string, files: readonly PackedMemory[], mode: Mode, home: Home, notes: readonly MemoryNote[]): Promise<MemoryLanded> {
  const landed: MemoryLanded = { written: 0, skipped: 0, refused: [] };
  const ours = (file: PackedMemory): boolean => file.project === AGENT_NOTES || file.project === home.project;
  for (const file of files) if (!ours(file)) landed.refused.push({ path: file.name, reason: home.project === null ? home.unknown : otherProject(file.project) });
  const live = new Map(notes.filter((note) => !note.deleted).map((note) => [note.path, note]));
  for (const file of files.filter(ours)) {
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
