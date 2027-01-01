import { PHONE_IMAGE_MAX } from '@metro-labs/core/phone-browser';

const SIDE_MAX = 4096;
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);

export interface Jpeg {
  width: number;
  height: number;
}

function frameOf(bytes: Buffer): Jpeg | null {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes.readUInt8(at + 1);
    if (FRAMES.has(marker)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

export function jpegOf(image: string): Jpeg | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return null;
  const bytes = Buffer.from(image, 'base64');
  if (bytes.length < 128 || bytes.length > PHONE_IMAGE_MAX || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  const size = frameOf(bytes);
  return size !== null && [size.width, size.height].every((side) => side > 0 && side <= SIDE_MAX) ? size : null;
}
