import { createHash } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import { ORG_SKILL_FILE_MAX, SKILL_MD_MAX } from '@metro-labs/core/skill-check';
import { SKILL_FILES_MAX, SKILL_HASH } from '@metro-labs/core/skill-source';
import { ApiError } from '@metro-labs/http/api-error';

export type FileInput = { path: string; executable: boolean | null } & ({ bytes: Buffer } | { keep: string });

const PATH_MAX = 240;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TEXT_TYPES = new Set(['application/json', 'application/yaml', 'application/xml', 'application/toml', 'application/sql', 'application/x-sh', 'image/svg+xml', 'application/octet-stream']);

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const mayBeText = (type: string, size: number): boolean => size <= SKILL_MD_MAX && (type.startsWith('text/') || TEXT_TYPES.has(type));

function sized(path: string, bytes: Buffer): Buffer {
  if (bytes.byteLength > ORG_SKILL_FILE_MAX) throw new ApiError(`${path} is larger than ${String(ORG_SKILL_FILE_MAX / 1024 / 1024)} MiB.`, 413);
  return bytes;
}

function contentOf(path: string, raw: Record<string, unknown>): { bytes: Buffer } | { keep: string } {
  const given = ['text', 'base64', 'keep'].filter((key) => raw[key] !== undefined);
  if (given.length !== 1) throw new ApiError(`${path} needs exactly one of text, base64 or keep.`, 400);
  if (typeof raw.text === 'string') return { bytes: sized(path, Buffer.from(raw.text, 'utf8')) };
  if (typeof raw.base64 === 'string') {
    if (!BASE64.test(raw.base64)) throw new ApiError(`${path} is not valid base64.`, 400);
    return { bytes: sized(path, Buffer.from(raw.base64, 'base64')) };
  }
  if (typeof raw.keep === 'string' && SKILL_HASH.test(raw.keep)) return { keep: raw.keep };
  throw new ApiError(`${path} needs text, base64 or keep as text, keep being a SHA-256 in hex.`, 400);
}

function fileInput(raw: unknown): FileInput {
  if (!isRecord(raw) || typeof raw.path !== 'string' || raw.path === '' || raw.path.length > PATH_MAX) throw new ApiError(`Every file needs a path of 1 to ${String(PATH_MAX)} characters.`, 400);
  if (raw.executable !== undefined && typeof raw.executable !== 'boolean') throw new ApiError(`executable of ${raw.path} must be true or false.`, 400);
  return { path: raw.path, executable: typeof raw.executable === 'boolean' ? raw.executable : null, ...contentOf(raw.path, raw) };
}

export function filesInput(raw: unknown): FileInput[] {
  if (!Array.isArray(raw)) throw new ApiError('files must be a list.', 400);
  if (raw.length > SKILL_FILES_MAX) throw new ApiError(`A skill holds ${String(SKILL_FILES_MAX)} files at most.`, 413);
  return raw.map(fileInput);
}

export const starterSkill = (name: string): Buffer =>
  Buffer.from(`---\nname: ${name}\ndescription: Say when the agent should use this skill.\n---\n\nWrite the instructions for the agent here.\n`, 'utf8');
