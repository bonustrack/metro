import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { forgetLastChat, lastChat, noteLastChat, removeOldOwnerChat, setLastChatFile } from '../src/channels/last-chat.ts';
import { viewFiles } from '../src/agent-user/view.ts';
import { asked, ChatsRig, FOREIGN_LINE, LINE, OTHER_LINE } from './chats-rig.ts';
import { settle, waitFor } from './wait.ts';

let dir = '';
let file = '';

const saved = (): unknown => JSON.parse(readFileSync(file, 'utf8'));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-last-chat-'));
  file = join(dir, 'last-chat.json');
});

afterEach(() => {
  forgetLastChat();
  rmSync(dir, { recursive: true, force: true });
});

describe('the last chat file', () => {
  test('is written 0600 only when the chat changes, and read back after a restart', () => {
    setLastChatFile(file);
    expect(lastChat()).toBeUndefined();
    expect(existsSync(file)).toBe(false);
    noteLastChat(LINE);
    expect(saved()).toEqual({ version: 1, line: LINE });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    rmSync(file);
    noteLastChat(LINE);
    expect(existsSync(file)).toBe(false);
    noteLastChat(OTHER_LINE);
    expect(saved()).toEqual({ version: 1, line: OTHER_LINE });
    forgetLastChat();
    setLastChatFile(file);
    expect(lastChat()).toBe(OTHER_LINE);
  });

  test('a missing, broken or foreign file is ignored, and nothing throws', () => {
    for (const text of ['{not json', '[]', '"metro://x"', JSON.stringify({ line: LINE }), JSON.stringify({ version: 2, line: LINE }), JSON.stringify({ version: 1, line: 42 }), JSON.stringify({ version: 1, line: 'https://evil.example' }), JSON.stringify({ version: 1, line: `metro://${'x'.repeat(1_000)}` })]) {
      writeFileSync(file, text);
      forgetLastChat();
      setLastChatFile(file);
      expect(lastChat()).toBeUndefined();
    }
    forgetLastChat();
    setLastChatFile(join(dir, 'missing.json'));
    expect(lastChat()).toBeUndefined();
    const folder = join(dir, 'a-folder.json');
    mkdirSync(folder);
    forgetLastChat();
    setLastChatFile(folder);
    expect(lastChat()).toBeUndefined();
    noteLastChat(LINE);
    expect(lastChat()).toBe(LINE);
  });

  test('keeps nothing without a file, and never a line that is not a chat line', () => {
    noteLastChat(LINE);
    expect(lastChat()).toBeUndefined();
    setLastChatFile(file);
    noteLastChat('https://evil.example');
    noteLastChat('');
    expect(lastChat()).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  test('is never copied into the agent view', () => {
    writeFileSync(file, JSON.stringify({ version: 1, line: LINE }));
    expect([...viewFiles(dir, () => null).keys()]).not.toContain('last-chat.json');
  });
});

describe('the old owner chat file', () => {
  test('is removed at boot with its temp file, and nothing else is touched', () => {
    writeFileSync(join(dir, 'approval-line.json'), JSON.stringify({ line: LINE }));
    writeFileSync(join(dir, 'approval-line.json.tmp-123'), '{');
    writeFileSync(join(dir, 'approval-line.json.bak'), '{}');
    writeFileSync(join(dir, '.tail-lock'), '1');
    expect(removeOldOwnerChat(dir)).toBe(2);
    expect(existsSync(join(dir, 'approval-line.json'))).toBe(false);
    expect(existsSync(join(dir, 'approval-line.json.tmp-123'))).toBe(false);
    expect(existsSync(join(dir, 'approval-line.json.bak'))).toBe(true);
    expect(existsSync(join(dir, '.tail-lock'))).toBe(true);
  });

  test('a folder or a link with that name is left alone, and a missing folder is harmless', () => {
    mkdirSync(join(dir, 'approval-line.json'));
    expect(removeOldOwnerChat(dir)).toBe(0);
    expect(existsSync(join(dir, 'approval-line.json'))).toBe(true);
    const other = mkdtempSync(join(tmpdir(), 'metro-last-chat-link-'));
    try {
      writeFileSync(join(other, 'target'), 'keep');
      symlinkSync(join(other, 'target'), join(other, 'approval-line.json'));
      expect(removeOldOwnerChat(other)).toBe(0);
      expect(readFileSync(join(other, 'target'), 'utf8')).toBe('keep');
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    expect(removeOldOwnerChat(join(dir, 'missing'))).toBe(0);
  });
});

describe('a permission prompt after a restart', () => {
  const rig = new ChatsRig();
  const kept = (): unknown => JSON.parse(readFileSync(rig.lastChatFile, 'utf8'));

  beforeAll(() => rig.start());

  afterAll(() => rig.stop());

  beforeEach(async () => {
    await rig.restart();
    await rig.chat(LINE, `hello before the restart ${randomUUID()}`);
    expect(kept()).toEqual({ version: 1, line: LINE });
    await rig.restart();
    rig.reset();
  });

  afterEach(() => rig.unlink());

  test('posts its link to the last chat seen before the restart, and a new chat then replaces it', async () => {
    expect(await rig.ask('abcde', { command: 'ls' })).toBe(LINE);
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('abcde', LINE, 'Bash')]);
    await rig.chat(OTHER_LINE, 'a new chat');
    expect(kept()).toEqual({ version: 1, line: OTHER_LINE });
    expect(await rig.ask('bcdef', { command: 'ls' })).toBe(OTHER_LINE);
  });

  test('still waits on metro.box only when that chat is of another agent, or messages are paused', async () => {
    writeFileSync(rig.lastChatFile, JSON.stringify({ version: 1, line: FOREIGN_LINE }));
    await rig.restart();
    expect(await rig.ask('cdefg', { command: 'ls' })).toBeUndefined();
    await rig.chat(LINE, 'back on its own chat');
    rig.live(false);
    try {
      expect(await rig.ask('efghk', { command: 'ls' })).toBeUndefined();
    } finally {
      rig.live(true);
    }
    await settle(50);
    expect(rig.says()).toEqual([]);
  });

  test('a broken file after the restart, or a chat of a removed channel, only means no chat is known', async () => {
    for (const [id, text] of [['fghkm', '{broken'], ['ghkmn', JSON.stringify({ version: 1, line: 'metro://telegram-bot/tb000000001/-100777' })]] as const) {
      writeFileSync(rig.lastChatFile, text);
      await rig.restart();
      expect(await rig.ask(id, { command: 'ls' })).toBeUndefined();
    }
    await settle(50);
    expect(rig.says()).toEqual([]);
  });
});
