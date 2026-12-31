import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installDependencies, prepareRuntime } from '../src/runtime-install.js';

const PACKAGE_ENTRY = join('node_modules', '@metro-labs', 'daemon', 'src', 'server.ts');

const MANIFEST = {
  core: { pino: '^9', viem: '2.52.2', zod: '^3' },
  stations: {},
};

let root = '';
let bun = '';
let calls = '';
const lines: string[] = [];

function stageSources(version: string, core: Record<string, string> = MANIFEST.core): string {
  const sources = join(root, `sources-${version}`);
  mkdirSync(join(sources, 'node_modules', '@metro-labs', 'daemon', 'src'), { recursive: true });
  writeFileSync(join(sources, 'node_modules', '@metro-labs', 'daemon', 'src', 'server.ts'), `export const v = '${version}';\n`);
  writeFileSync(join(sources, 'server.ts'), "import './node_modules/@metro-labs/daemon/src/server.ts';\n");
  writeFileSync(join(sources, 'runtime.json'), JSON.stringify({ version }));
  writeFileSync(join(sources, 'stations.json'), JSON.stringify({ ...MANIFEST, core }));
  return sources;
}

const installs = (): number => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').length : 0);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'metro-cli-runtime-'));
  bun = join(root, 'bun');
  calls = join(root, 'calls.log');
  writeFileSync(bun, `#!/bin/sh\necho "$PWD $*" >> ${calls}\nmkdir -p node_modules\n`);
  chmodSync(bun, 0o755);
  lines.length = 0;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the runtime store', () => {
  test('a first serve copies metro, installs its packages, and a second serve installs nothing', () => {
    const sources = stageSources('1');
    const store = join(root, 'store');
    const log = (line: string): void => {
      lines.push(line);
    };
    const first = prepareRuntime({ sources, store, bun, log });
    expect(first).toEqual({ dir: store, entry: join(store, 'server.ts') });
    expect(readFileSync(join(store, PACKAGE_ENTRY), 'utf8')).toContain("'1'");
    expect(readFileSync(first.entry, 'utf8')).toContain('@metro-labs/daemon/src/server.ts');
    const pkg = JSON.parse(readFileSync(join(store, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies)).toEqual(['pino', 'viem', 'zod']);
    expect(installs()).toBe(1);
    expect(lines).toHaveLength(1);
    expect(prepareRuntime({ sources, store, bun, log })).toEqual(first);
    expect(installs()).toBe(1);
  });

  test('a new metro version replaces the copied sources without reinstalling unchanged packages; a new package installs', () => {
    const store = join(root, 'store');
    prepareRuntime({ sources: stageSources('1'), store, bun });
    const next = prepareRuntime({ sources: stageSources('2'), store, bun });
    expect(readFileSync(join(store, PACKAGE_ENTRY), 'utf8')).toContain("'2'");
    expect(installs()).toBe(1);
    prepareRuntime({ sources: stageSources('3', { ...MANIFEST.core, werift: '^1' }), store, bun });
    expect(installs()).toBe(2);
    expect(JSON.parse(readFileSync(join(store, 'package.json'), 'utf8'))).toMatchObject({ dependencies: { werift: '^1' } });
  });

  test('a failed install throws and leaves no marker, so the next serve retries', () => {
    writeFileSync(bun, '#!/bin/sh\nexit 3\n');
    const store = join(root, 'store');
    mkdirSync(store, { recursive: true });
    expect(() => installDependencies(store, { pino: '^9' }, bun, () => undefined)).toThrow('exit 3');
    expect(existsSync(join(store, 'node_modules', '.metro-installed'))).toBe(false);
  });

  test('sources without a manifest are refused, never run in place', () => {
    const sources = join(root, 'repo');
    mkdirSync(sources, { recursive: true });
    expect(() => prepareRuntime({ sources, store: join(root, 'unused'), bun })).toThrow('stations.json');
    expect(existsSync(join(root, 'unused'))).toBe(false);
  });

  test('a store synced before the shim existed gets it on the next serve, stamp or no stamp', () => {
    const sources = stageSources('1');
    const store = join(root, 'store');
    prepareRuntime({ sources, store, bun, log: () => undefined });
    rmSync(join(store, 'server.ts'));
    const again = prepareRuntime({ sources, store, bun, log: () => undefined });
    expect(again.entry).toBe(join(store, 'server.ts'));
    expect(readFileSync(again.entry, 'utf8')).toContain('@metro-labs/daemon/src/server.ts');
  });

  test('the plugin marketplace an older metro staged in the store goes with the next new version', () => {
    const store = join(root, 'store');
    prepareRuntime({ sources: stageSources('1'), store, bun, log: () => undefined });
    mkdirSync(join(store, 'marketplace', 'plugin', '.claude-plugin'), { recursive: true });
    writeFileSync(join(store, 'marketplace', 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'metro', version: '1' }));
    prepareRuntime({ sources: stageSources('1'), store, bun, log: () => undefined });
    expect(existsSync(join(store, 'marketplace'))).toBe(true);
    prepareRuntime({ sources: stageSources('2'), store, bun, log: () => undefined });
    expect(existsSync(join(store, 'marketplace'))).toBe(false);
    expect(readFileSync(join(store, 'runtime.json'), 'utf8')).toBe(JSON.stringify({ version: '2' }));
    expect(installs()).toBe(1);
  });
});
