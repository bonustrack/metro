import { randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline, Readable, Transform } from 'node:stream';
import { CHAT_FILE_MAX, CHAT_PARTS_MAX, fileNameOf, fileTypeOf, INLINE_IMAGE_TYPES, type ChatFile } from '@metro-labs/core/chat';
import type { ChatImageFacts } from '@metro-labs/core/chat-image';
import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { existsSync, readFileSync, realpathSync, statSync } from '../agent-user/agent-fs.js';
import { checkHomeFile, copyIntoHome, moveHome, receiveHomeFile, removeHome, sweepHome, writeHomeText, type HomeFileCheck } from '../agent-user/home-fs.js';
import { capFolder } from './files-cap.js';
import { drawPreview, type Drawn } from './preview-draw.js';

export const CHAT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const EPHEMERAL_DIR = '_ephemeral';
const SIDECAR_MAX = 4096;
const PATH_MAX = 4096;
const DRAIN_MAX = 2 * CHAT_FILE_MAX;
const EMPTY_FOLDER_MINUTES = 10;
const KEPT_MS = 7 * 24 * 60 * 60_000;
const KEPT_MAX_BYTES = 2048 * 1024 * 1024;
const SWEEP_MS = 10 * 60_000;
const NO_HOME = 'This box has no agent user to keep chat files, so nothing is kept. Reinstall Metro on this box, then try again.';
const SIDECAR = '.meta.json';
const PREVIEW = '.preview.webp';
const PREVIEW_TYPE = 'image/webp';
const UNDRAWN_MAX = 2_000;
const EXT_RE = /^[a-z0-9]{1,10}$/;

export interface MissingFile {
  name: string;
  type: string;
  size: number;
}

export interface TurnFile extends MissingFile {
  path: string;
}

export function extOf(name: string): string {
  const at = name.lastIndexOf('.');
  const ext = at === -1 ? '' : name.slice(at + 1).toLowerCase();
  return EXT_RE.test(ext) ? ext : '';
}

interface Sidecar {
  name: string;
  type: string;
  size: number;
  chat: string;
  message: string;
  at: number;
}

export interface StoredFile extends Sidecar {
  path: string;
}

interface Shared {
  path: string;
  name: string;
  type: string;
}

export interface ShareInput extends Shared {
  chat: string;
  message: string;
  ephemeral?: boolean;
}

export interface StoreInput {
  chat: string;
  message: string;
  name: string;
  type: string;
  bytes: Buffer;
  ephemeral?: boolean;
}

const idOf = (value: unknown): string | null => (typeof value === 'string' && CHAT_ID_RE.test(value) ? value : null);

function sidecarOf(raw: unknown): Sidecar | null {
  if (!isRecord(raw)) return null;
  const name = fileNameOf(raw.name);
  const chat = idOf(raw.chat);
  const message = idOf(raw.message);
  const { size, at } = raw;
  if (name === null || chat === null || message === null || typeof size !== 'number' || typeof at !== 'number') return null;
  return { name, type: fileTypeOf(raw.type), size, chat, message, at };
}

const plainPath = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= PATH_MAX && isAbsolute(value) && resolve(value) === value && !/[\0\n]/.test(value);

export const shareIndexOf = (value: Record<string, unknown>): number | null =>
  typeof value.n === 'number' && Number.isInteger(value.n) && value.n >= 0 && value.n < CHAT_PARTS_MAX ? value.n : null;

export function shareOf(value: Record<string, unknown>): Shared | null {
  const { path } = value;
  if (!plainPath(path)) return null;
  return { path, name: fileNameOf(value.name) ?? fileNameOf(basename(path)) ?? 'file', type: fileTypeOf(value.type) };
}

function exactly(body: Readable, size: number): Readable {
  let total = 0;
  const guard = new Transform({
    transform(chunk: Buffer, _enc, done): void {
      total += chunk.length;
      if (total > DRAIN_MAX) done(new ApiError('This file is larger than metro.box said it would be.', 400));
      else if (total > size) done();
      else done(null, chunk);
    },
    flush(done): void {
      if (total === size) done();
      else done(new ApiError(total > size ? 'This file is larger than metro.box said it would be.' : 'This file ended before all of it arrived.', 400));
    },
  });
  return pipeline(body, guard, (err) => {
    if (err) log.debug({ err: errMsg(err) }, 'chat: a file upload ended early');
  });
}

export class ChatFiles {
  private readonly drawing = new Map<string, Promise<Drawn | null>>();
  private readonly undrawn = new Set<string>();

  constructor(
    private readonly root: () => string | null,
    private readonly now: () => number = Date.now,
    private readonly drawer: typeof drawPreview = drawPreview,
  ) {}

  private base(): string {
    const root = this.root();
    if (root === null) throw new ApiError(NO_HOME, 503);
    return root;
  }

  private folderOf(chat: string, ephemeral = false): string {
    if (!CHAT_ID_RE.test(chat)) throw new ApiError('No such file.', 404);
    return ephemeral ? join(this.base(), EPHEMERAL_DIR, chat) : join(this.base(), chat);
  }

  private nameIn(chat: string, name: string, ephemeral = false): string {
    return join(this.folderOf(chat, ephemeral), name);
  }

  private pathOf(chat: string, id: string, name: string, ephemeral = false): string {
    if (!CHAT_ID_RE.test(id)) throw new ApiError('No such file.', 404);
    const ext = extOf(name);
    return this.nameIn(chat, ext === '' ? id : `${id}.${ext}`, ephemeral);
  }

  private sidecarOf(chat: string, id: string, ephemeral = false): string {
    if (!CHAT_ID_RE.test(id)) throw new ApiError('No such file.', 404);
    return this.nameIn(chat, `${id}${SIDECAR}`, ephemeral);
  }

  private keep(chat: string, id: string, meta: Sidecar, ephemeral = false): void {
    writeHomeText(this.sidecarOf(chat, id, ephemeral), JSON.stringify(meta), 0o600);
  }

  private inPlace(path: string): boolean {
    return realpathSync(path) === join(realpathSync(this.base()), relative(this.base(), path));
  }

  async receive(chat: string, message: string, file: ChatFile, body: Readable, ephemeral = false): Promise<void> {
    const path = this.pathOf(chat, file.id, file.name, ephemeral);
    const part = `${path}.up-${randomBytes(6).toString('hex')}`;
    try {
      await receiveHomeFile(part, exactly(body, file.size), 0o600);
    } catch (err) {
      removeHome(part);
      throw err;
    }
    moveHome(part, path);
    this.forget(this.nameIn(chat, `${file.id}${PREVIEW}`, ephemeral));
    this.keep(chat, file.id, { name: file.name, type: file.type, size: file.size, chat, message, at: this.now() }, ephemeral);
  }

  private forget(preview: string): void {
    this.undrawn.delete(preview);
    if (existsSync(preview)) removeHome(preview);
  }

  private metaOf(chat: string, side: string): Sidecar | null {
    if (!this.inPlace(side) || statSync(side).size > SIDECAR_MAX) return null;
    const meta = sidecarOf(JSON.parse(readFileSync(side, 'utf8')));
    return meta?.chat === chat ? meta : null;
  }

  find(chat: string, id: string, ephemeral = false): StoredFile | null {
    const side = this.sidecarOf(chat, id, ephemeral);
    try {
      const meta = this.metaOf(chat, side);
      if (meta === null) return null;
      const path = this.pathOf(chat, id, meta.name, ephemeral);
      const stat = statSync(path);
      return this.inPlace(path) && stat.isFile() ? { ...meta, size: stat.size, path } : null;
    } catch {
      return null;
    }
  }

  private draw(source: string, target: string): Promise<Drawn | null> {
    const going = this.drawing.get(target);
    if (going !== undefined) return going;
    const next = this.drawer(source, target)
      .then((made) => {
        if (made?.drawn === true) return made;
        if (this.undrawn.size >= UNDRAWN_MAX) this.undrawn.clear();
        this.undrawn.add(target);
        return made;
      })
      .finally(() => {
        this.drawing.delete(target);
      });
    this.drawing.set(target, next);
    return next;
  }

  private async factsOf(chat: string, { id, name, type }: ChatFile, ephemeral: boolean): Promise<ChatImageFacts> {
    if (!INLINE_IMAGE_TYPES.has(type)) return {};
    return (await this.draw(this.pathOf(chat, id, name, ephemeral), this.nameIn(chat, `${id}${PREVIEW}`, ephemeral)))?.facts ?? {};
  }

  private kept(file: StoredFile, path: string): StoredFile | null {
    try {
      const stat = statSync(path);
      return this.inPlace(path) && stat.isFile() ? { ...file, type: PREVIEW_TYPE, size: stat.size, path } : null;
    } catch {
      return null;
    }
  }

  async preview(file: StoredFile, id: string, ephemeral = false): Promise<StoredFile | null> {
    if (!INLINE_IMAGE_TYPES.has(file.type)) return null;
    const path = this.nameIn(file.chat, `${id}${PREVIEW}`, ephemeral);
    const kept = this.kept(file, path);
    if (kept !== null || this.undrawn.has(path)) return kept;
    await this.draw(file.path, path);
    return this.kept(file, path);
  }

  ready(chat: string, message: string, files: readonly ChatFile[], ephemeral = false): { files: TurnFile[]; missing: MissingFile[] } {
    const arrived: TurnFile[] = [];
    const missing: MissingFile[] = [];
    for (const file of files) {
      const stored = this.find(chat, file.id, ephemeral);
      const { name, type, size } = file;
      if (stored?.message === message && stored.size === size && stored.path === this.pathOf(chat, file.id, name, ephemeral)) arrived.push({ path: stored.path, name, type, size });
      else missing.push({ name, type, size });
    }
    return { files: arrived, missing };
  }

  check(path: string): Promise<HomeFileCheck> {
    return checkHomeFile(path, realpathSync(dirname(this.base())), CHAT_FILE_MAX);
  }

  async share(input: ShareInput): Promise<ChatFile> {
    const root = this.base();
    const id = newId();
    const ephemeral = input.ephemeral === true;
    const path = this.pathOf(input.chat, id, input.name, ephemeral);
    const size = await copyIntoHome(input.path, path, realpathSync(dirname(root)), CHAT_FILE_MAX);
    this.keep(input.chat, id, { name: input.name, type: input.type, size, chat: input.chat, message: input.message, at: this.now() }, ephemeral);
    const file: ChatFile = { id, name: input.name, type: input.type, size };
    return { ...file, ...(await this.factsOf(input.chat, file, ephemeral)) };
  }

  async store(input: StoreInput): Promise<ChatFile> {
    const file: ChatFile = { id: newId(), name: input.name, type: input.type, size: input.bytes.length };
    await this.receive(input.chat, input.message, file, Readable.from([input.bytes]), input.ephemeral === true);
    return { ...file, ...(await this.factsOf(input.chat, file, input.ephemeral === true)) };
  }

  removeEphemeral(chat: string): void {
    const root = this.root();
    if (root === null || !CHAT_ID_RE.test(chat)) return;
    try {
      removeHome(join(root, EPHEMERAL_DIR, chat), true);
    } catch (err) {
      log.warn({ code: (err as NodeJS.ErrnoException).code }, 'chat: private chat files could not be removed');
    }
  }

  clearEphemeral(): void {
    const root = this.root();
    if (root === null) return;
    try {
      removeHome(join(root, EPHEMERAL_DIR), true);
    } catch (err) {
      log.warn({ code: (err as NodeJS.ErrnoException).code }, 'chat: leftover private chat files could not be removed');
    }
  }

  async sweep(ttlMs: number, maxBytes: number): Promise<number> {
    const root = this.root();
    if (root === null) return 0;
    const old = await sweepHome(root, Math.ceil(ttlMs / 60_000), EMPTY_FOLDER_MINUTES);
    return old + capFolder(root, maxBytes);
  }
}

export function startChatFileReaper(files: ChatFiles): void {
  files.clearEphemeral();
  const run = (): void => {
    files
      .sweep(KEPT_MS, KEPT_MAX_BYTES)
      .then((removed) => {
        if (removed > 0) log.info({ removed }, 'chat: old chat files were removed');
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'chat: old chat files could not be removed');
      });
  };
  run();
  setInterval(run, SWEEP_MS).unref?.();
}
