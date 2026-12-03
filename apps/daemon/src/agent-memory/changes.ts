import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import type { MemoryAction, MemoryApi, SyncNote, WriterKind } from './api.js';
import type { MemoryCopy } from './copy.js';
import { OLD_MEMORY_LEFT } from './old-memory.js';

const TEXT_MAX = 8 * 1024 * 1024;

export const MEMORY_WRITE = 'memory_write';
export const MEMORY_EDIT = 'memory_edit';
export const MEMORY_DELETE = 'memory_delete';
export const MEMORY_MOVE = 'memory_move';

export const NOT_MOVED_YET = 'Metro has not set up your memory yet: it does once this agent is linked to its organization on metro.box. Try again in a few minutes.';
const TOO_LARGE = 'This text is too large for a memory note. Split it into smaller notes.';

export interface Changed {
  text: string;
  error: boolean;
}

export interface ChangeDeps {
  api: MemoryApi;
  copy: MemoryCopy;
  moved: () => boolean;
  held: () => boolean;
}

interface Request {
  action: MemoryAction;
  path: string;
  body: Record<string, unknown>;
}

const refused = (text: string): Changed => ({ text, error: true });

class Refused extends Error {}

function pathOf(value: unknown, what = 'path'): string {
  if (typeof value !== 'string' || !isMemoryPath(value)) throw new Refused(`${what}: ${MEMORY_PATH_HELP}`);
  return value;
}

function textOf(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new Refused(`${what} must be text.`);
  if (Buffer.byteLength(value, 'utf8') > TEXT_MAX) throw new Refused(TOO_LARGE);
  return value;
}

const withRevision = (copy: MemoryCopy, path: string, body: Record<string, unknown>): Record<string, unknown> => {
  const held = copy.noteAt(path);
  return held === null ? body : { ...body, revision: held.revision };
};

function requestOf(name: string, args: Record<string, unknown>, copy: MemoryCopy): Request {
  const path = pathOf(args.path);
  if (name === MEMORY_WRITE) return { action: 'write', path, body: withRevision(copy, path, { path, text: textOf(args.text, 'text') }) };
  if (name === MEMORY_EDIT) {
    const old = textOf(args.old, 'old');
    if (old === '') throw new Refused('old must not be empty: copy the exact text to replace from the note.');
    return { action: 'edit', path, body: { path, old, new: textOf(args.new, 'new'), all: args.all === true } };
  }
  if (name === MEMORY_DELETE) return { action: 'delete', path, body: withRevision(copy, path, { path }) };
  if (name === MEMORY_MOVE) return { action: 'move', path, body: withRevision(copy, path, { path, to: pathOf(args.to, 'to') }) };
  throw new Refused(`unknown tool: ${name}`);
}

const sizeWords = (bytes: number): string => (bytes >= 1024 ? `${String(Math.round(bytes / 102.4) / 10)} KiB` : `${String(bytes)} bytes`);

function answerText(request: Request, note: SyncNote, root: string): string {
  if (request.action === 'delete') return `Deleted ${request.path}. Metro keeps its versions, so an admin can bring it back on metro.box.`;
  const where = `Your memory copy has it at ${join(root, ...note.path.split('/'))}.`;
  if (request.action === 'move') return `Moved ${request.path} to ${note.path} (revision ${String(note.revision)}). ${where}`;
  const verb = request.action === 'write' ? 'Saved' : 'Changed';
  return `${verb} ${note.path} (revision ${String(note.revision)}, ${sizeWords(note.size)}). ${where}`;
}

function refreshSoon(copy: MemoryCopy): void {
  copy.sync().catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'agent-memory: the memory copy could not be read after a refused change');
  });
}

export async function changeMemory(deps: ChangeDeps, name: string, args: Record<string, unknown>, kind: WriterKind): Promise<Changed> {
  if (!deps.moved()) return refused(deps.held() ? OLD_MEMORY_LEFT : NOT_MOVED_YET);
  let request: Request;
  try {
    request = requestOf(name, args, deps.copy);
  } catch (err) {
    if (err instanceof Refused) return refused(err.message);
    throw err;
  }
  let note: SyncNote;
  try {
    note = await deps.api.change(request.action, request.body, kind);
  } catch (err) {
    refreshSoon(deps.copy);
    return refused(errMsg(err));
  }
  deps.copy.apply(note);
  if (request.action === 'move') deps.copy.forgetPath(request.path, note.id);
  deps.copy.save();
  deps.copy.soon();
  log.info({ action: request.action, kind, revision: note.revision }, 'agent-memory: a memory change was saved');
  return { text: answerText(request, note, deps.copy.root), error: false };
}
