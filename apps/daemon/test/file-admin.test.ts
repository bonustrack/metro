import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLocalAgent, localListAgents, localOwner, setLocalOwner } from '../src/agents/file-admin.ts';
import { AgentFileError, listAgentFiles, parseAgentFile, readAgentFile } from '../src/agents/files.ts';
import { agentIdForKey, setKeyMap } from '../src/agents/keys.ts';
import { loadAgent, setSoleAgent, soleAgent } from '../src/agents/load.ts';

const OWNER = 'org_01TESTOWNER000000';
const OTHER = 'org_01OTHERORG000000';
const KEY = `mk_${'k'.repeat(43)}`;
let dir = '';
const path = (): string => join(dir, 'agent.json');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-admin-'));
  setKeyMap([]);
});

afterEach(() => {
  setKeyMap([]);
  setSoleAgent(null);
  rmSync(dir, { recursive: true, force: true });
});

test('the operator sets the owner, trimmed, 0600, and may change it; a wallet address reads as no owner', () => {
  setLocalOwner(` ${OWNER}\n`, dir);
  expect(localOwner(dir)).toBe(OWNER);
  expect(statSync(join(dir, '.owner')).mode & 0o777).toBe(0o600);
  expect(() => setLocalOwner('nope', dir)).toThrow(/not an organization id/);
  expect(setLocalOwner(OTHER, dir)).toBe(OTHER);
  writeFileSync(join(dir, '.owner'), '0xef8305e140ac520225daf050e2f71d5fbcc543e7\n');
  expect(localOwner(dir)).toBeNull();
});

describe('the agent file', () => {
  test('is made once an organization owns the daemon, 0600, with a fresh key and the empty list an older version needs', () => {
    expect(ensureLocalAgent(dir)).toBe('no-owner');
    expect(loadAgent(dir)).toBeNull();
    setLocalOwner(OWNER, dir);
    expect(ensureLocalAgent(dir)).toBe('created');
    expect(ensureLocalAgent(dir)).toBe('present');
    expect(statSync(path()).mode & 0o777).toBe(0o600);
    const stored = JSON.parse(readFileSync(path(), 'utf8')) as Record<string, string>;
    expect(stored).toEqual({ version: 1, id: expect.any(String), name: null, key: expect.stringMatching(/^mk_[A-Za-z0-9_-]{43}$/), stations: [] } as never);
    expect(loadAgent(dir)).toEqual({ id: stored.id ?? '', name: stored.id ?? '' });
    expect(agentIdForKey(stored.key ?? '')).toBe(stored.id ?? '');
    expect(localListAgents(dir)).toEqual([{ id: stored.id ?? '', name: null }]);
  });

  test('left with channels, an owner or connectors by an older version, is read past them and never rewritten', () => {
    const old = JSON.stringify({ version: 1, id: 'agent000001', name: 'tony', key: KEY, owner: 'x', connectors: [{}], stations: [{ station: 'xmtp', id: 'x1', config: { privateKey: 'x' } }, 'broken'] });
    writeFileSync(path(), old);
    expect(loadAgent(dir)).toEqual({ id: 'agent000001', name: 'tony' });
    expect(soleAgent()).toEqual({ id: 'agent000001', name: 'tony' });
    expect(readAgentFile(path())).toEqual({ version: 1, id: 'agent000001', name: 'tony', key: KEY });
    expect(agentIdForKey(KEY)).toBe('agent000001');
    expect(ensureLocalAgent(dir)).toBe('present');
    expect(readFileSync(path(), 'utf8')).toBe(old);
  });

  test('with a broken shape says which field, and never what it holds', () => {
    const cases: [unknown, RegExp][] = [['{', /not valid JSON/], [[], /not a JSON object|version/], [{ version: 2 }, /version must be 1/], [{ version: 1, id: 'no' }, /id is not/], [{ version: 1, id: 'agent000001', name: 'has space' }, /name is not/], [{ version: 1, id: 'agent000001', key: 'SECRET!' }, /key is not an agent key/]];
    for (const [raw, reason] of cases) {
      const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
      expect(() => parseAgentFile(text, 'agent.json')).toThrow(AgentFileError);
      expect(() => parseAgentFile(text, 'agent.json')).toThrow(reason);
      expect(() => parseAgentFile(text, 'agent.json')).not.toThrow(/SECRET/);
    }
    expect(listAgentFiles(dir)).toEqual([]);
  });
});
