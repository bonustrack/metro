import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { openBytes, sealBytes } from './secrets.js';

export interface MemoryKeys {
  seal: Buffer;
  path: Buffer;
}

export interface NoteRef {
  owner: string;
  space: string;
  note: string;
}

const PATH_INFO = 'metro-memory-path/v1';
const PATH_KEY_BYTES = 32;

export const memoryKeys = (key: Buffer): MemoryKeys => ({ seal: key, path: Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), PATH_INFO, PATH_KEY_BYTES)) });

export const pathHash = (keys: MemoryKeys, owner: string, space: string, path: string): string =>
  createHmac('sha256', keys.path).update(`${owner}\n${space}\n${path}`).digest('base64url');

const pathId = (ref: NoteRef): string => `${ref.space}/${ref.note}/path`;
const contentId = (ref: NoteRef, revision: number): string => `${ref.space}/${ref.note}/${String(revision)}`;
const importId = (agent: string): string => `${agent}/import`;
const approvalId = (store: string, digest: string): string => `${store}/approval/${digest}`;

export const sealPath = (keys: MemoryKeys, ref: NoteRef, path: string): string => sealBytes(keys.seal, ref.owner, pathId(ref), Buffer.from(path, 'utf8'), 'memory');

export const openPath = (keys: MemoryKeys, ref: NoteRef, sealed: string): string => openBytes(keys.seal, ref.owner, pathId(ref), sealed, 'memory').toString('utf8');

export const sealContent = (keys: MemoryKeys, ref: NoteRef, revision: number, bytes: Uint8Array): string => sealBytes(keys.seal, ref.owner, contentId(ref, revision), bytes, 'memory');

export const openContent = (keys: MemoryKeys, ref: NoteRef, revision: number, sealed: string): Buffer => openBytes(keys.seal, ref.owner, contentId(ref, revision), sealed, 'memory');

export const sealAnswer = (keys: MemoryKeys, owner: string, agent: string, value: unknown): string =>
  sealBytes(keys.seal, owner, importId(agent), Buffer.from(JSON.stringify(value), 'utf8'), 'memory');

export const openAnswer = (keys: MemoryKeys, owner: string, agent: string, sealed: string): unknown =>
  JSON.parse(openBytes(keys.seal, owner, importId(agent), sealed, 'memory').toString('utf8')) as unknown;

export const sealApprovalPreview = (key: Buffer, owner: string, store: string, digest: string, preview: string): string =>
  sealBytes(key, owner, approvalId(store, digest), Buffer.from(preview, 'utf8'), 'memory');

export const openApprovalPreview = (key: Buffer, owner: string, store: string, digest: string, sealed: string): string =>
  openBytes(key, owner, approvalId(store, digest), sealed, 'memory').toString('utf8');

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
