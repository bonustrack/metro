#!/usr/bin/env node
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO = join(CLI, '..', '..');
const OUT = join(CLI, 'runtime');
const MODULES = join(OUT, 'node_modules', '@metro-labs');

const SOURCES = [
  ['apps/daemon', 'daemon'],
  ['packages/core', 'core'],
  ['packages/http', 'http'],
  ['packages/inference', 'inference'],
];
rmSync(OUT, { recursive: true, force: true });
mkdirSync(MODULES, { recursive: true });

for (const [from, name] of SOURCES) {
  const src = join(REPO, from);
  const dest = join(MODULES, name);
  mkdirSync(dest, { recursive: true });
  cpSync(join(src, 'src'), join(dest, 'src'), { recursive: true });
  cpSync(join(src, 'package.json'), join(dest, 'package.json'));
}

writeFileSync(join(OUT, 'server.ts'), "import './node_modules/@metro-labs/daemon/src/server.ts';\n");

const { version } = JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8'));

const vendor = (from) => {
  const { dependencies = {} } = JSON.parse(readFileSync(join(REPO, from, 'package.json'), 'utf8'));
  return Object.fromEntries(
    Object.entries(dependencies)
      .filter(([name]) => !name.startsWith('@metro-labs/'))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
};
const manifest = {
  core: Object.fromEntries(
    SOURCES.flatMap(([from]) => Object.entries(vendor(from))).sort(([a], [b]) => a.localeCompare(b)),
  ),
  stations: {},
};
writeFileSync(join(OUT, 'stations.json'), `${JSON.stringify(manifest, null, 2)}\n`);

const RUNNER = join(OUT, 'sdk-runner');
cpSync(join(REPO, 'packages', 'sdk-runner', 'src'), join(RUNNER, 'src'), { recursive: true });
const RUNNER_CORE = join(RUNNER, 'node_modules', '@metro-labs', 'core');
cpSync(join(REPO, 'packages', 'core', 'src'), join(RUNNER_CORE, 'src'), { recursive: true });
cpSync(join(REPO, 'packages', 'core', 'package.json'), join(RUNNER_CORE, 'package.json'));
const runnerDeps = Object.fromEntries(
  [...Object.entries(vendor('packages/core')), ...Object.entries(vendor('packages/sdk-runner'))].sort(([a], [b]) => a.localeCompare(b)),
);
writeFileSync(join(RUNNER, 'runner.json'), `${JSON.stringify({ version, dependencies: runnerDeps }, null, 2)}\n`);
writeFileSync(join(OUT, 'runtime.json'), `${JSON.stringify({ version }, null, 2)}\n`);
process.stdout.write(`staged the metro runtime ${version}\n`);
