import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AGENT_NAME_RE, ID_RE } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';

const AGENT_FILE = 'agent.json';

const KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;

export class AgentFileError extends Error {}

export interface AgentFile {
  version: 1;
  id: string;
  name: string | null;
  key: string | null;
}

export const agentFilePath = (dir = agentsDir()): string => join(dir, AGENT_FILE);

export function agentsDir(): string {
  const explicit = process.env.METRO_AGENTS_DIR?.trim();
  return explicit !== undefined && explicit !== ''
    ? explicit
    : join(homedir(), '.metro', 'agents');
}

function fail(path: string, reason: string): never {
  throw new AgentFileError(`${path}: ${reason}`);
}

function optionalMatch(
  value: unknown,
  re: RegExp,
  path: string,
  what: string,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !re.test(value)) fail(path, what);
  return value;
}

export function parseAgentFile(raw: string, path: string): AgentFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail(path, 'is not valid JSON');
  }
  if (!isRecord(parsed)) fail(path, 'is not a JSON object');
  if (parsed.version !== 1) fail(path, 'version must be 1');
  const { id } = parsed;
  if (typeof id !== 'string' || !ID_RE.test(id))
    fail(path, 'id is not an 11-character id');
  return {
    version: 1,
    id,
    name: optionalMatch(parsed.name, AGENT_NAME_RE, path, 'name is not a valid agent name'),
    key: optionalMatch(parsed.key, KEY_RE, path, 'key is not an agent key'),
  };
}

export function readAgentFile(path: string): AgentFile {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    fail(path, 'cannot be read');
  }
  return parseAgentFile(raw, path);
}

export function listAgentFiles(dir = agentsDir()): string[] {
  const fixed = agentFilePath(dir);
  return existsSync(fixed) ? [fixed] : [];
}
