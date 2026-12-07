import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentSpace, heldMemory, lockMemory, rewriteContents, rewriteImport, rewriteNotes, type HeldMemory, type ResealedNote } from '@metro-labs/connectors/db/memory';
import { moveMemoryReads } from '@metro-labs/connectors/db/memory-reads';
import { moveOwnCollection } from '@metro-labs/connectors/db/memory-stores';
import { sealKey } from '@metro-labs/connectors/memory-model';
import { memoryKeys, openAnswer, openContent, openPath, pathHash, sealAnswer, sealContent, sealPath, type MemoryKeys } from '@metro-labs/connectors/memory-seal';

interface Moving {
  keys: MemoryKeys;
  agent: string;
  from: string;
  to: string;
}

interface Resealed {
  notes: ResealedNote[];
  contents: { note: string; revision: number; content: string }[];
  answer: string | null;
}

const cannotOpen = (): ApiError => new ApiError("The agent's memory could not be opened for the move, so nothing moved.", 500);

function resealed(m: Moving, held: HeldMemory): Resealed {
  if (held.notes.some((note) => note.owner !== m.from) || (held.imported !== null && held.imported.owner !== m.from)) throw cannotOpen();
  const notes = held.notes.map((note) => {
    const path = openPath(m.keys, { owner: m.from, space: m.agent, note: note.id }, note.path);
    return { id: note.id, owner: m.to, path: sealPath(m.keys, { owner: m.to, space: m.agent, note: note.id }, path), pathHash: pathHash(m.keys, m.to, m.agent, path) };
  });
  const contents = held.versions.map((row) => {
    const bytes = openContent(m.keys, { owner: m.from, space: m.agent, note: row.note }, row.revision, row.content);
    return { note: row.note, revision: row.revision, content: sealContent(m.keys, { owner: m.to, space: m.agent, note: row.note }, row.revision, bytes) };
  });
  const answer = held.imported === null ? null : sealAnswer(m.keys, m.to, m.agent, openAnswer(m.keys, m.from, m.agent, held.imported.answer));
  return { notes, contents, answer };
}

function resealedOrRefused(m: Moving, held: HeldMemory): Resealed {
  try {
    return resealed(m, held);
  } catch (err) {
    log.warn({ agent: m.agent, from: m.from, to: m.to, err: errMsg(err) }, 'memory: the move could not open this agent memory');
    throw cannotOpen();
  }
}

export async function moveAgentMemory(tx: Database, seal: Buffer | null, agent: string, from: string, to: string): Promise<void> {
  await lockMemory(tx, agentSpace(agent));
  const reads = await moveMemoryReads(tx, agent, from, to);
  await moveOwnCollection(tx, agent, from, to, Date.now());
  const held = await heldMemory(tx, agent);
  if (held.notes.length === 0 && held.imported === null) return;
  const done = resealedOrRefused({ keys: memoryKeys(sealKey({ seal: () => seal })), agent, from, to }, held);
  await rewriteNotes(tx, agent, done.notes);
  await rewriteContents(tx, done.contents);
  if (done.answer !== null) await rewriteImport(tx, agent, to, done.answer);
  log.info({ agent, from, to, notes: done.notes.length, versions: done.contents.length, reads }, 'memory: an agent memory moved with its agent');
}
