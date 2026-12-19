import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { agentPath, agentUser, agentUserExpected, asUser, asUserSession, forgetAgentUser, tmuxBin, tmuxMissing, type AgentUser, type UserHost } from '../src/agent-user/user.ts';
import type { RuntimeFs } from '../src/agent-user/agent-runtime.ts';
import { moveHome, receiveHomeFile, removeHome, writeHomeText } from '../src/agent-user/home-fs.ts';
import { viewFiles } from '../src/agent-user/view.ts';
import { setupOf } from '@metro-labs/inference/delivered';
import { modelViewText } from '../src/gateway/effective.ts';
import { makeConnection } from '../../../packages/inference/test/model-fixture.ts';

const AGENT: AgentUser = { name: 'agent', uid: 1001, gid: 1001, home: '/home/agent' };
const host = (over: Partial<UserHost> = {}): UserHost => ({ metro: true, lookup: (name) => (name === 'agent' ? AGENT : null), ...over });

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-agent-user-'));
  forgetAgentUser();
});

afterEach(() => {
  forgetAgentUser();
});

describe('which user Claude Code runs as', () => {
  test('always for a daemon running as the metro user, never elsewhere, and only once the user exists', () => {
    expect(agentUser(host())).toEqual(AGENT);
    forgetAgentUser();
    expect(agentUserExpected(host({ metro: false }))).toBe(false);
    expect(agentUser(host({ metro: false }))).toBeNull();
    expect(agentUser(host({ lookup: () => null }))).toBeNull();
  });

  test('a command runs through sudo as the agent, with a clean environment of its own', () => {
    expect(asUser(null, 'tmux', ['-V'])).toEqual(['tmux', ['-V']]);
    const [file, args] = asUser(AGENT, 'tmux', ['has-session', '-t', 'metro'], { EXTRA: '1', PATH: '/home/agent/.local/bin' });
    expect(file).toBe('sudo');
    expect(args.slice(0, 6)).toEqual(['-n', '-u', 'agent', '--', 'env', '-i']);
    expect(args).toContain('HOME=/home/agent');
    expect(args).toContain('USER=agent');
    expect(args).toContain('EXTRA=1');
    expect(args.filter((a) => a.startsWith('PATH='))).toEqual(['PATH=/usr/bin:/bin']);
    expect(args.filter((a) => a.startsWith('LC_ALL='))).toEqual(['LC_ALL=C']);
    expect(args.slice(-4)).toEqual(['tmux', 'has-session', '-t', 'metro']);
  });

  test("the agent's own programs keep its path, and tmux is named by its full path for an agent user only", () => {
    expect(asUserSession(null, 'node', ['cli.js'])).toEqual(['node', ['cli.js']]);
    const [, args] = asUserSession(AGENT, '/usr/bin/tmux', ['new-session'], { TERM: 'xterm-256color' });
    expect(args.filter((a) => a.startsWith('PATH='))).toEqual([`PATH=${agentPath(AGENT)}`]);
    expect(agentPath(AGENT)).toStartWith('/home/agent/.local/bin:');
    expect(args.slice(-2)).toEqual(['/usr/bin/tmux', 'new-session']);
    expect(args.some((a) => a.startsWith('LC_ALL='))).toBe(false);
    expect(tmuxBin(null)).toBe('tmux');
  });

  test('tmux is taken from /usr/bin, else from /usr/local/bin when only root can change it, and a missing one names both', () => {
    const dir = { uid: 0, mode: 0o40755, dir: true };
    const fsOf = (nodes: Record<string, { uid: number; mode: number; dir?: boolean }>): RuntimeFs => ({
      lstat: (path) => {
        const node = ({ '/': dir, '/usr': dir, '/usr/bin': dir, '/usr/local': dir, '/usr/local/bin': dir, ...nodes })[path];
        if (node === undefined) throw new Error(`ENOENT ${path}`);
        return { uid: node.uid, mode: node.mode, isFile: () => node.dir !== true, isDirectory: () => node.dir === true };
      },
      realpath: (path) => path,
    });
    const tmux = { uid: 0, mode: 0o100755 };
    expect(tmuxBin(AGENT, fsOf({ '/usr/bin/tmux': tmux, '/usr/local/bin/tmux': tmux }))).toBe('/usr/bin/tmux');
    expect(tmuxBin(AGENT, fsOf({ '/usr/local/bin/tmux': tmux }))).toBe('/usr/local/bin/tmux');
    expect(tmuxBin(AGENT, fsOf({ '/usr/local/bin/tmux': { uid: 1001, mode: 0o100755 } }))).toBe('/usr/bin/tmux');
    expect(tmuxBin(AGENT, fsOf({ '/usr/local/bin/tmux': { uid: 0, mode: 0o100775 } }))).toBe('/usr/bin/tmux');
    expect(tmuxBin(AGENT, fsOf({ '/usr/local/bin': { uid: 0, mode: 0o40777, dir: true }, '/usr/local/bin/tmux': tmux }))).toBe('/usr/bin/tmux');
    expect(tmuxMissing(AGENT)).toContain('/usr/bin/tmux or /usr/local/bin/tmux');
    expect(tmuxMissing(null)).toBe('tmux is not installed on this machine');
  });
});

describe('the Metro files the agent may read', () => {
  test('carry the key and the route, never a channel credential or a provider key, and an old rules snapshot is removed', () => {
    writeFileSync(
      join(dir, 'agent.json'),
      JSON.stringify({ version: 1, id: 'agent000001', key: 'secret-agent-key-0123456789', stations: [{ station: 'telegram-bot', id: 'tb1', config: { token: 'bot-SECRET' } }] }),
    );
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ version: 2, route: 'c1', connections: [{ id: 'c1', provider: 'openrouter', model: 'x/y', apiKey: 'sk-SECRET', label: 'OpenRouter' }] }));
    const delivered = { route: { primary: { connection: 'c1', model: 'x/y' }, fallbacks: [] }, source: 'organization' as const, connections: [makeConnection('openrouter', { id: 'c1', apiKey: 'sk-SECRET' })] };
    writeFileSync(join(dir, 'policy.json'), '{"version":1}');
    writeFileSync(join(dir, 'voice.json'), JSON.stringify({ provider: 'elevenlabs', apiKey: 'xi-SECRET' }));
    expect(viewFiles(dir).get('model.json')).toBeNull();
    const files = viewFiles(dir, () => modelViewText(setupOf(delivered)));
    expect(files.has('voice.json')).toBe(false);
    const all = [...files.values()].join('\n');
    expect(all).not.toContain('SECRET');
    expect(JSON.parse(files.get('agent.json') ?? '')).toEqual({ version: 1, id: 'agent000001', key: 'secret-agent-key-0123456789' });
    expect(JSON.parse(files.get('model.json') ?? '')).toEqual({ version: 2, route: 'c1', connections: [{ id: 'c1', provider: 'openrouter', model: 'x/y' }], models: ['openrouter:x/y'] });
    expect(files.has('policy.json')).toBe(true);
    expect(files.get('policy.json')).toBeNull();
    expect(files.get('mcp-token')).toBeNull();
    expect(files.get('system-prompt.md')).toBeNull();
  });
});

describe('writing into the home Claude Code uses, when no agent user is set', () => {
  test('writes, stamps, moves, streams and removes like plain file calls', async () => {
    const path = join(dir, 'a', 'b', 'note.md');
    writeHomeText(path, 'hi', 0o640, new Date('2026-01-02T03:04:05.000Z'), null);
    expect(readFileSync(path, 'utf8')).toBe('hi');
    expect(statSync(path).mode & 0o777).toBe(0o640);
    expect(statSync(path).mtime.toISOString()).toBe('2026-01-02T03:04:05.000Z');
    moveHome(path, join(dir, 'moved.md'), null);
    await receiveHomeFile(join(dir, 'x', 'big.jsonl'), Readable.from([Buffer.from('{"a":1}\n')]), 0o600, null);
    expect(readFileSync(join(dir, 'x', 'big.jsonl'), 'utf8')).toBe('{"a":1}\n');
    removeHome(join(dir, 'a'), true, null);
    expect(existsSync(join(dir, 'a'))).toBe(false);
    expect(existsSync(join(dir, 'moved.md'))).toBe(true);
  });
});
