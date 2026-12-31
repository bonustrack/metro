import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@metro-labs/http/api-error';
import { isOrganizationId } from '@metro-labs/http/user-token';
import { ensureSecureDir, writeSecure } from '@metro-labs/core/secure-fs';
import { newId } from '@metro-labs/core/ids';
import { agentFilePath, agentsDir, listAgentFiles, readAgentFile } from './files.js';

const OWNER_FILE = '.owner';

export interface AgentSummary {
  id: string;
  name: string | null;
}

function parseOwner(raw: string): string | null {
  const text = raw.trim();
  return isOrganizationId(text) ? text : null;
}

export function localOwner(dir = agentsDir()): string | null {
  try {
    return parseOwner(readFileSync(join(dir, OWNER_FILE), 'utf8'));
  } catch {
    return null;
  }
}

export function setLocalOwner(raw: string, dir = agentsDir()): string {
  const owner = parseOwner(raw);
  if (owner === null) throw new ApiError(`'${raw}' is not an organization id`, 400);
  ensureSecureDir(dir);
  writeSecure(join(dir, OWNER_FILE), `${owner}\n`);
  return owner;
}

export const localListAgents = (dir = agentsDir()): AgentSummary[] =>
  listAgentFiles(dir).map(readAgentFile).map(({ id, name }) => ({ id, name }));

export type Ensured = 'created' | 'present' | 'no-owner';

export function ensureLocalAgent(dir = agentsDir()): Ensured {
  if (listAgentFiles(dir).length > 0) return 'present';
  if (localOwner(dir) === null) return 'no-owner';
  const agent = { version: 1, id: newId(), name: null, key: `mk_${randomBytes(32).toString('base64url')}`, stations: [] };
  writeSecure(agentFilePath(dir), `${JSON.stringify(agent, null, 2)}\n`);
  return 'created';
}
