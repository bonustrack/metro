import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32, deflateSync } from 'node:zlib';
import type { ChatFile } from '@metro-labs/core/chat';
import { ChatFiles } from '../src/chat/files.ts';
import { drawPreview, type Drawn } from '../src/chat/preview-draw.ts';

const CHAT = 'chat0000001';
const MESSAGE = 'msg00000001';
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const home = mkdtempSync(join(tmpdir(), 'metro-chat-previews-'));
const root = join(home, 'chat-files');

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}

function pngOf(width: number, height: number): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let at = 0; at < rows.length; at += 1) rows[at] = at % (width * 3 + 1) === 0 ? 0 : (at * 7) % 251;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const store = (files: ChatFiles, bytes: Buffer, type = 'image/png'): Promise<ChatFile> => files.store({ chat: CHAT, message: MESSAGE, name: 'chart.png', type, bytes });

describe('the small copy of a chat image', () => {
  test('an image the agent shares carries its sides and a blur, and its small copy is a WebP of 1200 pixels at most', async () => {
    const files = new ChatFiles(() => root);
    const file = await store(files, pngOf(2400, 1600));
    expect(file).toMatchObject({ width: 2400, height: 1600, preview: expect.stringMatching(/^data:image\/png;base64,/) });
    const found = files.find(CHAT, file.id);
    const small = found === null ? null : await files.preview(found, file.id);
    expect(small).toMatchObject({ type: 'image/webp', path: join(root, CHAT, `${file.id}.preview.webp`) });
    expect(await new Bun.Image(small?.path ?? '').metadata()).toMatchObject({ width: 1200, height: 800, format: 'webp' });
    expect(statSync(small?.path ?? '').mode & 0o777).toBe(0o600);
    expect(readdirSync(join(root, CHAT)).filter((name) => name.includes('.metro-'))).toEqual([]);
  });

  test('a moving image keeps its facts and no small copy, and junk has neither', async () => {
    const files = new ChatFiles(() => root);
    const moving = await store(files, GIF, 'image/gif');
    expect(moving).toMatchObject({ width: 1, height: 1 });
    const junk = await store(files, Buffer.from('hello'));
    expect(junk).toEqual({ id: junk.id, name: 'chart.png', type: 'image/png', size: 5 });
    for (const file of [moving, junk]) {
      const found = files.find(CHAT, file.id);
      expect(found === null ? 'missing' : await files.preview(found, file.id)).toBeNull();
    }
  });

  test('an uploaded image gets its small copy at the first view, drawn once for all who ask, and a new upload replaces it', async () => {
    let draws = 0;
    const files = new ChatFiles(() => root, Date.now, (source, target): Promise<Drawn | null> => {
      draws += 1;
      return drawPreview(source, target);
    });
    const upload = (bytes: Buffer): Promise<void> => files.receive(CHAT, MESSAGE, { id: 'file0000001', name: 'photo.png', type: 'image/png', size: bytes.length }, Readable.from([bytes]));
    const view = async (): Promise<string | null> => {
      const found = files.find(CHAT, 'file0000001');
      return found === null ? null : (await files.preview(found, 'file0000001'))?.path ?? null;
    };
    await upload(Buffer.from('broken'));
    expect([await view(), await view(), draws]).toEqual([null, null, 1]);
    await upload(pngOf(40, 30));
    const [one, two] = await Promise.all([view(), view()]);
    expect(one).toBe(two);
    expect(draws).toBe(2);
    await upload(pngOf(30, 40));
    expect(existsSync(one ?? '')).toBe(false);
    expect(await new Bun.Image((await view()) ?? '').metadata()).toMatchObject({ width: 30, height: 40 });
  });

  test('an image with too many pixels is refused before it is decoded', async () => {
    const dir = join(home, 'large');
    mkdirSync(dir);
    const bomb = pngOf(4, 4);
    bomb.writeUInt32BE(30_000, 16);
    bomb.writeUInt32BE(30_000, 20);
    bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29);
    writeFileSync(join(dir, 'bomb.png'), bomb);
    expect((await drawPreview(join(dir, 'bomb.png'), join(dir, 'out.webp')))?.drawn ?? false).toBe(false);
    expect(existsSync(join(dir, 'out.webp'))).toBe(false);
  });
});
