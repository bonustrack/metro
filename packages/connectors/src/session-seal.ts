import { gunzipSync, gzipSync } from 'node:zlib';
import { SESSION_CHUNK_BYTES } from '@metro-labs/core/session-paths';
import { openBytes, openSecret, sealBytes, sealSecret } from './secrets.js';

const chunkId = (row: string, seq: number): string => `${row}/${String(seq)}`;

export const sealChunk = (key: Buffer, agent: string, row: string, seq: number, plain: Buffer): string => sealBytes(key, agent, chunkId(row, seq), gzipSync(plain), 'session');

export const openChunk = (key: Buffer, agent: string, row: string, seq: number, body: string): Buffer =>
  gunzipSync(openBytes(key, agent, chunkId(row, seq), body, 'session'), { maxOutputLength: SESSION_CHUNK_BYTES });

export const sealTitle = (key: Buffer, agent: string, row: string, title: string): string => sealSecret(key, agent, `${row}/title`, title, 'session');

export const openTitle = (key: Buffer, agent: string, row: string, sealed: string): string => String(openSecret(key, agent, `${row}/title`, sealed, 'session'));
