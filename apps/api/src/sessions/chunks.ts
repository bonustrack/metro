import { SESSION_CHUNK_BYTES as CHUNK_BYTES } from '@metro-labs/core/session-paths';
import { sealChunk } from '@metro-labs/connectors/session-seal';
import type { Database } from '../db/client.js';
import { chunkHashes, putChunk } from '../db/agent-sessions.js';
import { sha256Of, type SentChunk } from './files.js';

export interface ChunkPlace {
  key: Buffer;
  agent: string;
  row: string;
  now: number;
}

export async function putChunks(tx: Database, place: ChunkPlace, chunks: readonly SentChunk[]): Promise<number> {
  const kept = new Map((await chunkHashes(tx, [place.row])).map((hash) => [hash.seq, hash.sha256]));
  let written = 0;
  for (const chunk of chunks) {
    const sha256 = sha256Of(chunk.data);
    if (kept.get(chunk.seq) === sha256) continue;
    await putChunk(tx, { session: place.row, seq: chunk.seq, start: chunk.seq * CHUNK_BYTES, bytes: chunk.data.length, sha256, body: sealChunk(place.key, place.agent, place.row, chunk.seq, chunk.data), at: place.now });
    written += 1;
  }
  return written;
}
