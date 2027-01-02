import { beforeEach, describe, expect, test } from 'bun:test';
import { configurePlatform, memoryKeyValue, readItem, writeItem } from '@metro-labs/client/platform';
import { rememberMediaShape, mediaShape } from '../src/lib/media-shape.ts';

const KEY = 'metro.video.shapes';

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

describe("the shape of a picture or a video, kept on this device", () => {
  test('one never shown has no shape, one shown keeps its own', () => {
    expect(mediaShape('a')).toBeNull();
    rememberMediaShape('a', 9 / 16);
    rememberMediaShape('b', 16 / 9);
    expect(mediaShape('a')).toBe(9 / 16);
    expect(mediaShape('b')).toBe(16 / 9);
  });

  test('a size that is no shape is never kept', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) rememberMediaShape('a', bad);
    expect(mediaShape('a')).toBeNull();
    expect(readItem(KEY)).toBeNull();
  });

  test('only the 200 shown last are kept', () => {
    for (let n = 0; n < 205; n += 1) rememberMediaShape(`v${String(n)}`, 1 + n);
    rememberMediaShape('v5', 2);
    expect(mediaShape('v0')).toBeNull();
    expect(mediaShape('v5')).toBe(2);
    expect(mediaShape('v204')).toBe(205);
  });

  test('a broken value on the device reads as nothing kept', () => {
    for (const broken of ['{', '{"a":1}', '[["a","wide"],["b",0],[1,2],"x"]']) {
      writeItem(KEY, broken);
      expect(mediaShape('a')).toBeNull();
      expect(mediaShape('b')).toBeNull();
    }
    writeItem(KEY, '[["a",1.5],["b",0]]');
    expect(mediaShape('a')).toBe(1.5);
  });
});
