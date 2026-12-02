import { describe, expect, test } from 'bun:test';
import { pickRuntime, type RuntimeFs } from '../src/agent-user/agent-runtime.ts';

interface Node {
  uid: number;
  mode: number;
  dir?: boolean;
}

const ROOT_DIR: Node = { uid: 0, mode: 0o755, dir: true };
const ROOT_BIN: Node = { uid: 0, mode: 0o755 };

function fakeFs(nodes: Record<string, Node>, links: Record<string, string> = {}): RuntimeFs {
  const all: Record<string, Node> = { '/': ROOT_DIR, '/usr': ROOT_DIR, '/usr/bin': ROOT_DIR, '/usr/local': ROOT_DIR, '/usr/local/bin': ROOT_DIR, ...nodes };
  return {
    lstat: (path) => {
      const node = all[path];
      if (node === undefined) throw new Error(`ENOENT ${path}`);
      return { uid: node.uid, mode: node.mode, isFile: () => node.dir !== true, isDirectory: () => node.dir === true };
    },
    realpath: (path) => links[path] ?? path,
  };
}

const CANDIDATES = ['/var/lib/metro/.bun/bin/bun', '/usr/local/bin/bun', '/usr/local/bin/node', '/usr/bin/node'];

describe('the runtime the agent runs for the memory move', () => {
  test('skips one the agent or metro owns, one in a folder others can change, and one others cannot run', () => {
    const fs = fakeFs({
      '/var': ROOT_DIR,
      '/var/lib': ROOT_DIR,
      '/var/lib/metro': { uid: 999, mode: 0o711, dir: true },
      '/var/lib/metro/.bun': { uid: 999, mode: 0o700, dir: true },
      '/var/lib/metro/.bun/bin': { uid: 999, mode: 0o755, dir: true },
      '/var/lib/metro/.bun/bin/bun': { uid: 999, mode: 0o755 },
      '/usr/local/bin': { uid: 0, mode: 0o775, dir: true },
      '/usr/local/bin/bun': ROOT_BIN,
      '/usr/local/bin/node': ROOT_BIN,
      '/usr/bin/node': ROOT_BIN,
    });
    expect(pickRuntime(fs, CANDIDATES)).toBe('/usr/bin/node');
    expect(pickRuntime(fakeFs({ '/usr/bin/node': { uid: 0, mode: 0o750 }, '/usr/local/bin/bun': { uid: 1001, mode: 0o755 }, '/usr/local/bin/node': { uid: 0, mode: 0o757 } }), CANDIDATES)).toBeNull();
  });

  test('follows a link and checks where it leads, and the folders on both sides', () => {
    const target = { '/opt': ROOT_DIR, '/opt/node': ROOT_DIR, '/opt/node/bin': ROOT_DIR, '/opt/node/bin/node': ROOT_BIN };
    expect(pickRuntime(fakeFs(target, { '/usr/local/bin/node': '/opt/node/bin/node' }), ['/usr/local/bin/node'])).toBe('/opt/node/bin/node');
    const agentOwned = { ...target, '/opt/node': { uid: 1002, mode: 0o755, dir: true } };
    expect(pickRuntime(fakeFs(agentOwned, { '/usr/local/bin/node': '/opt/node/bin/node' }), ['/usr/local/bin/node'])).toBeNull();
    expect(pickRuntime(fakeFs({ ...target, '/usr/local/bin': { uid: 0, mode: 0o777, dir: true } }, { '/usr/local/bin/node': '/opt/node/bin/node' }), ['/usr/local/bin/node'])).toBeNull();
  });

  test('none at all, a missing one, or a name with no path, means no move', () => {
    expect(pickRuntime(fakeFs({}), CANDIDATES)).toBeNull();
    expect(pickRuntime(fakeFs({ '/usr/bin/node': ROOT_BIN }), ['node', 'bun'])).toBeNull();
  });
});
