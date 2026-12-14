import { SESSION_CHUNK_BYTES, sessionIdOf } from '@metro-labs/core/session-paths';
import { sendSessionPiece } from '../api/agent-sessions.js';
import { toBase64 } from './bytes.js';

const CHUNKS_PER_PIECE = 16;

const chunksOf = (bytes: Uint8Array, from: number, to: number): { seq: number; data: string }[] =>
  Array.from({ length: to - from }, (_, i) => ({ seq: from + i, data: toBase64(bytes.subarray((from + i) * SESSION_CHUNK_BYTES, (from + i + 1) * SESSION_CHUNK_BYTES)) }));

export async function importSession(agent: string, session: string, text: string): Promise<boolean> {
  const bytes = new TextEncoder().encode(text);
  if (sessionIdOf(session) === null || bytes.length === 0) return false;
  const count = Math.ceil(bytes.length / SESSION_CHUNK_BYTES);
  for (let from = 0; from < count; from += CHUNKS_PER_PIECE) {
    const to = Math.min(count, from + CHUNKS_PER_PIECE);
    const skipped = await sendSessionPiece(agent, session, { chunks: chunksOf(bytes, from, to), ...(to === count ? { size: bytes.length } : {}) });
    if (skipped !== null) return false;
  }
  return true;
}
