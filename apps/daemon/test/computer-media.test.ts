import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IMAGE_MAX, PDF_MAX } from '../src/computer/media.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, textOf } from './computer-host.ts';

const home = freshHome();
const host = localHost(home);
const read = (path: string, more: Record<string, unknown> = {}) => runComputerTool('read_file', { path, ...more }, new ComputerSession(), host);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201f0f0c5e30000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n', 'latin1');

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('read_file with images and PDFs', () => {
  test('an image comes back as MCP image content, after one line that says what it is', async () => {
    writeFileSync(join(home, 'dot.png'), PNG);
    const result = await read('dot.png');
    expect(result.isError).toBeUndefined();
    expect(result.content[0]).toEqual({ type: 'text', text: `${join(home, 'dot.png')}: PNG image, ${String(PNG.length)} bytes` });
    expect(result.content[1]).toEqual({ type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' });
  });

  test('the extension is read in any case, and a JPEG, GIF and WebP get their own type', async () => {
    const files: [string, Buffer, string][] = [
      ['photo.JPG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), 'image/jpeg'],
      ['anim.gif', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), 'image/gif'],
      ['pic.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 ')]), 'image/webp'],
    ];
    for (const [name, bytes, mimeType] of files) {
      writeFileSync(join(home, name), bytes);
      expect((await read(name)).content[1]).toEqual({ type: 'image', data: bytes.toString('base64'), mimeType });
    }
  });

  test('a PDF comes back as an embedded resource with its file url', async () => {
    writeFileSync(join(home, 'doc.pdf'), PDF);
    const result = await read('~/doc.pdf', { offset: 5 });
    expect(result.isError).toBeUndefined();
    expect(result.content[1]).toEqual({ type: 'resource', resource: { uri: `file://${join(home, 'doc.pdf')}`, mimeType: 'application/pdf', blob: PDF.toString('base64') } });
  });

  test('a file whose bytes do not match its extension is an error, never sent as an image', async () => {
    writeFileSync(join(home, 'fake.png'), 'just text\n');
    const result = await read('fake.png');
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(`read_file: ${join(home, 'fake.png')} does not hold a PNG image`);
  });

  test('an image or a PDF over its cap is an error that names the cap', async () => {
    writeFileSync(join(home, 'big.png'), Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX)]));
    const image = await read('big.png');
    expect(image.isError).toBe(true);
    expect(textOf(image)).toStartWith(`read_file: ${join(home, 'big.png')} is over the ${String(IMAGE_MAX)} bytes read_file returns for a PNG image`);
    writeFileSync(join(home, 'big.pdf'), Buffer.concat([PDF, Buffer.alloc(PDF_MAX)]));
    expect(textOf(await read('big.pdf'))).toContain(`is over the ${String(PDF_MAX)} bytes read_file returns for a PDF`);
  });

  test('a missing image is the same clear error as a missing text file', async () => {
    const result = await read('gone.webp');
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('gone.webp');
    expect(result.content).toHaveLength(1);
  });
});
