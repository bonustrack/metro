import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeVoiceLeftovers } from '../src/boot/voice-leftovers.ts';

let dir = '';

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'metro-voice-leftovers-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test('the old voice settings and their temp files go, every other file stays', () => {
  const kept = ['agent.json', 'my-voice.json', 'voice.json.bak', 'voice.json.tmp-abc', 'voice.jsonx'];
  for (const name of [...kept, 'voice.json', 'voice.json.tmp-42']) writeFileSync(join(dir, name), '{"apiKey":"xi-SECRET"}');
  expect(removeVoiceLeftovers(dir)).toBe(2);
  expect(readdirSync(dir).sort()).toEqual(kept.sort());
  expect(removeVoiceLeftovers(dir)).toBe(0);
});

test('a link named voice.json and its target are left alone', () => {
  const target = join(dir, 'target');
  writeFileSync(target, 'keep');
  symlinkSync(target, join(dir, 'voice.json'));
  expect(removeVoiceLeftovers(dir)).toBe(0);
  expect(lstatSync(join(dir, 'voice.json')).isSymbolicLink()).toBe(true);
  expect(existsSync(target)).toBe(true);
});

test('a missing folder is no error', () => {
  expect(removeVoiceLeftovers(join(dir, 'missing'))).toBe(0);
});
