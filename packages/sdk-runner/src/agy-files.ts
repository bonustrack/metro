import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_FILE_MAX, fileNameOf } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import type { FileLine, SentFileLine } from './chat-lines.js';

export const AGY_AGENT = 'metro';
export const SHARE_CHUNK = 512 * 1024;
const SINCE_SLACK_MS = 2_000;
const NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;

const AGENT_FILE = `---
name: ${AGY_AGENT}
description: Answers metro.box chats for Metro.
mainAgent: true
inheritMcp: true
tools:
  - search_web
  - generate_image
---
`;

const IMAGE_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function chatFolder(home: string, chat: string | null): string {
  const folder = join(home, 'agy-chats', chat ?? `chat-${newId()}`);
  const agents = join(folder, '.agents', 'agents');
  mkdirSync(agents, { recursive: true, mode: 0o700 });
  const file = join(agents, `${AGY_AGENT}.md`);
  if (readText(file) !== AGENT_FILE) writeFileSync(file, AGENT_FILE, { mode: 0o600 });
  return folder;
}

export const brainFolder = (home: string, session: string): string => join(home, '.gemini', 'antigravity-cli', 'brain', session);

export interface FoundImage {
  path: string;
  name: string;
  type: string;
  size: number;
}

const typeOf = (name: string): string | null => IMAGE_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? null;

function prefixOf(name: unknown): string {
  return typeof name === 'string' && NAME_RE.test(name) ? `${name.toLowerCase()}_` : '';
}

function listed(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function imageAt(dir: string, name: string, since: number): (FoundImage & { at: number }) | null {
  const type = typeOf(name);
  if (type === null) return null;
  const path = join(dir, name);
  const stat = statSync(path, { throwIfNoEntry: false });
  const fits = stat !== undefined && stat.isFile() && stat.size > 0 && stat.size <= CHAT_FILE_MAX && stat.mtimeMs >= since - SINCE_SLACK_MS;
  return fits ? { path, name: fileNameOf(name) ?? 'image', type, size: stat.size, at: stat.mtimeMs } : null;
}

export function generatedImage(dir: string, imageName: unknown, since: number, shared: ReadonlySet<string>): FoundImage | null {
  const prefix = prefixOf(imageName);
  const found = listed(dir)
    .filter((name) => name.toLowerCase().startsWith(prefix) && !shared.has(name))
    .map((name) => imageAt(dir, name, since))
    .filter((image): image is FoundImage & { at: number } => image !== null)
    .sort((a, b) => b.at - a.at)[0];
  return found === undefined ? null : { path: found.path, name: found.name, type: found.type, size: found.size };
}

export function sendImage(image: FoundImage, r: string, n: number, write: (line: FileLine | SentFileLine) => void): boolean {
  let bytes: Buffer;
  try {
    bytes = readFileSync(image.path);
  } catch (err) {
    log.warn({ code: (err as NodeJS.ErrnoException).code }, 'agy: a generated image could not be read, so it is left out of the reply');
    return false;
  }
  if (bytes.length === 0 || bytes.length > CHAT_FILE_MAX) return false;
  for (let at = 0; at < bytes.length; at += SHARE_CHUNK) write({ t: 'file', r, n, at, data: bytes.subarray(at, at + SHARE_CHUNK).toString('base64') });
  write({ t: 'share', r, n, name: image.name, type: image.type, size: bytes.length });
  return true;
}
