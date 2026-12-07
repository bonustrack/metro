import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { isMemoryPath, MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { ApiError } from '@metro-labs/http/api-error';
import { agentSpace, importOf, insertImport, insertImported, lockMemory, memoryAgent, type ImportedNote } from '@metro-labs/connectors/db/memory';
import { ensureOwnCollection } from '@metro-labs/connectors/db/memory-stores';
import { limitsOf, sealKey, sizeWords, type MemoryDeps, type MemoryLimits } from '@metro-labs/connectors/memory-model';
import { memoryKeys, openAnswer, pathHash, sealAnswer, sealContent, sealPath, sha256Of, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { noAgent } from './model.js';
import { refusalsOf, type Refusal } from './read.js';

const ENTRIES_MAX = 20_000;
const SHOWN_PATH_MAX = 1024;

export interface ImportAnswer {
  imported: number;
  refused: Refusal[];
}

interface Entry {
  path: string;
  text: string | null;
  size: number;
}

interface Tally {
  seen: Set<string>;
  notes: number;
  bytes: number;
}

function sizeField(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new ApiError('A note size must be a whole number of bytes.', 400);
  return value;
}

function entryOf(value: unknown): Entry {
  if (!isRecord(value) || typeof value.path !== 'string') throw new ApiError('Every note needs a path.', 400);
  if (value.text !== undefined && value.text !== null && typeof value.text !== 'string') throw new ApiError('A note text must be text.', 400);
  const text = typeof value.text === 'string' ? value.text : null;
  return { path: value.path, text, size: text === null ? sizeField(value.size) : Buffer.byteLength(text, 'utf8') };
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const rank = (entry: Entry): number => (entry.path === MEMORY_INDEX ? 0 : 1);

function entriesOf(body: unknown): Entry[] {
  const notes = isRecord(body) ? body.notes : undefined;
  if (!Array.isArray(notes) || notes.length > ENTRIES_MAX) throw new ApiError(`notes must be a list of at most ${String(ENTRIES_MAX)} notes.`, 400);
  return notes.map(entryOf).sort((a, b) => rank(a) - rank(b) || byCode(a.path, b.path));
}

function refusalOf(entry: Entry, tally: Tally, limits: MemoryLimits): string | null {
  if (!isMemoryPath(entry.path)) return 'This is not a note path Metro keeps.';
  if (tally.seen.has(entry.path)) return 'This path is listed twice.';
  if (entry.size > limits.noteBytes) return `This note is over ${sizeWords(limits.noteBytes)}.`;
  if (entry.text === null) return 'The server did not send its text.';
  if (tally.notes + 1 > limits.agentNotes) return `The agent would have more than ${String(limits.agentNotes)} notes.`;
  if (tally.bytes + entry.size > limits.agentBytes) return `The notes would take more than ${sizeWords(limits.agentBytes)}.`;
  return null;
}

function sorted(entries: readonly Entry[], limits: MemoryLimits): { accepted: Entry[]; refused: Refusal[] } {
  const tally: Tally = { seen: new Set(), notes: 0, bytes: 0 };
  const accepted: Entry[] = [];
  const refused: Refusal[] = [];
  for (const entry of entries) {
    const reason = refusalOf(entry, tally, limits);
    if (isMemoryPath(entry.path)) tally.seen.add(entry.path);
    if (reason !== null) {
      refused.push({ path: entry.path.slice(0, SHOWN_PATH_MAX), size: entry.size, reason });
      continue;
    }
    accepted.push(entry);
    tally.notes += 1;
    tally.bytes += entry.size;
  }
  return { accepted, refused };
}

function importedNote(keys: MemoryKeys, owner: string, agent: string, entry: Entry, now: number): ImportedNote {
  const id = newId();
  const ref = { owner, space: agent, note: id };
  const bytes = Buffer.from(entry.text ?? '', 'utf8');
  return {
    note: { id, owner, agent, store: agent, pathHash: pathHash(keys, owner, agent, entry.path), path: sealPath(keys, ref, entry.path) },
    version: { note: id, revision: 1, content: sealContent(keys, ref, 1, bytes), size: bytes.byteLength, sha256: sha256Of(bytes), deleted: false, createdAt: now, createdBy: null, kind: 'import', origin: 'box', token: null, thread: null, agent },
  };
}

function keptAnswer(value: unknown): ImportAnswer {
  const imported = isRecord(value) && typeof value.imported === 'number' ? value.imported : 0;
  return { imported, refused: refusalsOf(value) };
}

export async function importMemory(deps: MemoryDeps, owner: string, agent: string, body: unknown): Promise<ImportAnswer> {
  const db = deps.db();
  const found = await memoryAgent(db, owner, agent);
  if (found === null) throw noAgent();
  if (found.host === null) throw new ApiError('This agent has no server, so it has no memory of its own to import.', 409);
  const keys = memoryKeys(sealKey(deps));
  const now = deps.now();
  const answer = await db.transaction(async (tx) => {
    await lockMemory(tx, agentSpace(agent));
    const kept = await importOf(tx, owner, agent);
    if (kept !== null) return { answer: keptAnswer(openAnswer(keys, owner, agent, kept.answer)), fresh: false };
    await ensureOwnCollection(tx, owner, agent, now);
    const { accepted, refused } = sorted(entriesOf(body), limitsOf(deps));
    await insertImported(tx, accepted.map((entry) => importedNote(keys, owner, agent, entry, now)), { updatedAt: now, updatedBy: null, updatedKind: 'import' });
    const fresh: ImportAnswer = { imported: accepted.length, refused };
    await insertImport(tx, { agent, owner, answer: sealAnswer(keys, owner, agent, fresh), imported: accepted.length, refused: refused.length, createdAt: now });
    return { answer: fresh, fresh: true };
  });
  if (answer.fresh) log.info({ owner, agent, imported: answer.answer.imported, refused: answer.answer.refused.length }, 'memory: an agent moved its memory to Metro');
  return answer.answer;
}
