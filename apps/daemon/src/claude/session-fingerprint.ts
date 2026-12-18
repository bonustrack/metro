import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { existsSync as agentHas, readFileSync as agentRead } from '../agent-user/agent-fs.js';
import { MCP_INSTRUCTIONS } from '../mcp/instructions.js';
import { cliPackageDir } from './cli-files.js';
import { claudeDir } from './files.js';

const FORMAT = 'metro-session-fingerprint/v1';
const RUNNER = join('runtime', 'sdk-runner');
const RUNNER_ENTRY = join(RUNNER, 'src', 'main.ts');
const RUNNER_MANIFEST = join(RUNNER, 'runner.json');
const RUNNER_CORE = join(RUNNER, 'node_modules', '@metro-labs', 'core');
const CLI_ENTRY = join('dist', 'cli.js');
const AGENT_COMMAND = join('dist', 'agent.js');
const RULES = join('skills', 'METRO.md');
const CORE = '@metro-labs/core/';
const SPECIFIER = /\b(?:from|import)\s*\(?\s*['"]([^'"\n]+)['"]/g;
const TYPE_ONLY = /^\s*(?:import|export)\s+type\s[^;]*?\bfrom\s*['"]([^'"\n]+)['"]/gm;

export interface LoadedInputs {
  cli: string;
  claude: string;
  launch: readonly string[];
}

interface Core {
  dir: string;
  exports: Record<string, unknown>;
}

type Files = Map<string, string | null>;

const missing = (err: unknown): boolean => {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (missing(err)) return null;
    throw err;
  }
}

function required(path: string): string {
  const text = readOrNull(path);
  if (text === null) throw new Error(`${path} is missing`);
  return text;
}

function coreOf(cli: string): Core {
  const dir = join(cli, RUNNER_CORE);
  const manifest: unknown = JSON.parse(required(join(dir, 'package.json')));
  return { dir, exports: isRecord(manifest) && isRecord(manifest.exports) ? manifest.exports : {} };
}

const sourceOf = (path: string): string => (path.endsWith('.js') && !existsSync(path) ? `${path.slice(0, -3)}.ts` : path);

function targetOf(from: string, spec: string, core: Core | null): string | null {
  if (spec.startsWith('.')) return sourceOf(resolve(dirname(from), spec));
  if (core === null || !spec.startsWith(CORE)) return null;
  const target = core.exports[`./${spec.slice(CORE.length)}`];
  return resolve(core.dir, typeof target === 'string' ? target : spec.slice(CORE.length));
}

function counted(text: string, pattern: RegExp): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [, spec = ''] of text.matchAll(pattern)) counts.set(spec, (counts.get(spec) ?? 0) + 1);
  return counts;
}

function runtimeImports(text: string): string[] {
  const erased = counted(text, TYPE_ONLY);
  return [...counted(text, SPECIFIER)].filter(([spec, uses]) => (erased.get(spec) ?? 0) < uses).map(([spec]) => spec);
}

function follow(cli: string, entry: string, core: Core | null, into: Files): void {
  const queue = [resolve(cli, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    const name = relative(cli, file);
    if (into.has(name)) continue;
    const text = readOrNull(file);
    into.set(name, text);
    for (const spec of text === null ? [] : runtimeImports(text)) {
      const target = targetOf(file, spec, core);
      if (target !== null) queue.push(target);
    }
  }
  if (into.get(entry) === null) throw new Error(`${join(cli, entry)} is missing`);
}

function runnerDependencies(cli: string): string {
  const manifest: unknown = JSON.parse(required(join(cli, RUNNER_MANIFEST)));
  const deps = isRecord(manifest) && isRecord(manifest.dependencies) ? manifest.dependencies : {};
  return JSON.stringify(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
}

const claudeFile = (path: string): string | null => (agentHas(path) ? agentRead(path, 'utf8') : null);

function loadedFiles(inputs: LoadedInputs): Files {
  const files: Files = new Map();
  follow(inputs.cli, RUNNER_ENTRY, coreOf(inputs.cli), files);
  files.set(CLI_ENTRY, required(join(inputs.cli, CLI_ENTRY)));
  follow(inputs.cli, AGENT_COMMAND, null, files);
  files.set(RULES, readOrNull(join(inputs.cli, RULES)));
  files.set('claude:settings.json', claudeFile(join(inputs.claude, 'settings.json')));
  files.set('claude:agents/worker.md', claudeFile(join(inputs.claude, 'agents', 'worker.md')));
  return files;
}

export function loadedFingerprint(inputs: LoadedInputs): string | null {
  try {
    const hash = createHash('sha256');
    const add = (name: string, text: string | null): void => {
      hash.update(`${name}\0${text === null ? 'missing' : `${String(text.length)}\0${text}`}\0`);
    };
    add(FORMAT, JSON.stringify(inputs.launch));
    add('runner dependencies', runnerDependencies(inputs.cli));
    add('mcp instructions', MCP_INSTRUCTIONS);
    for (const [name, text] of [...loadedFiles(inputs)].sort(([a], [b]) => a.localeCompare(b))) add(name, text);
    return hash.digest('hex');
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: could not read what the session loads, so the next update restarts it');
    return null;
  }
}

export const sessionFingerprint = (launch: readonly string[]): string | null => loadedFingerprint({ cli: cliPackageDir(), claude: claudeDir(), launch });
