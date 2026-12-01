import { createHash } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import { ORG_SKILL_FILE_MAX, SKILL_MD_MAX } from '@metro-labs/core/skill-check';
import { SKILL_FILES_MAX, SKILL_HASH } from '@metro-labs/core/skill-source';
import { ApiError } from '@metro-labs/http/api-error';

export type FileInput = { path: string; executable: boolean | null } & ({ bytes: Buffer } | { keep: string });

const PATH_MAX = 240;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TEXT_TYPES = new Set(['application/json', 'application/yaml', 'application/xml', 'application/toml', 'application/sql', 'application/x-sh', 'image/svg+xml', 'application/octet-stream']);
const OFFICE = 'application/vnd.openxmlformats-officedocument';

const TYPES: Record<string, string> = {
  md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain', text: 'text/plain', log: 'text/plain', ini: 'text/plain', cfg: 'text/plain', conf: 'text/plain', env: 'text/plain',
  csv: 'text/csv', tsv: 'text/tab-separated-values', html: 'text/html', htm: 'text/html', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/x-typescript', tsx: 'text/x-typescript', jsx: 'text/javascript',
  py: 'text/x-python', rb: 'text/x-ruby', go: 'text/x-go', rs: 'text/x-rust', java: 'text/x-java', c: 'text/x-c', h: 'text/x-c', cpp: 'text/x-c++', swift: 'text/x-swift', kt: 'text/x-kotlin',
  sh: 'application/x-sh', bash: 'application/x-sh', zsh: 'application/x-sh', sql: 'application/sql',
  json: 'application/json', yaml: 'application/yaml', yml: 'application/yaml', toml: 'application/toml', xml: 'application/xml', rels: 'application/xml', svg: 'image/svg+xml',
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon',
  zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: `${OFFICE}.wordprocessingml.document`, xlsx: `${OFFICE}.spreadsheetml.sheet`, pptx: `${OFFICE}.presentationml.presentation`,
  mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export function fileType(path: string): string {
  const name = path.split('/').at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  const extension = dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(TYPES, extension) ? (TYPES[extension] ?? 'application/octet-stream') : 'application/octet-stream';
}

export const mayBeText = (type: string, size: number): boolean => size <= SKILL_MD_MAX && (type.startsWith('text/') || TEXT_TYPES.has(type));

export function textOf(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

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
