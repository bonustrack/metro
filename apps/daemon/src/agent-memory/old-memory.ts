import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { peekAsAgent, treeStateAsAgent } from '../agent-user/agent-async.js';

const SETTINGS_MAX = 1024 * 1024;

export const OLD_MEMORY_LEFT = "This server still keeps the agent's notes in its old memory folder, which never moved to Metro, so Metro does not set up its memory here. Contact Metro support: the server needs Metro beta.350, which moves that folder, before a later version.";

async function customFolder(claude: string, home: string): Promise<string | null> {
  const file = await peekAsAgent(join(claude, 'settings.json'), SETTINGS_MAX);
  if (file === null) return null;
  let settings: unknown;
  try {
    settings = JSON.parse(file.text);
  } catch {
    return null;
  }
  const dir = isRecord(settings) && typeof settings.autoMemoryDirectory === 'string' ? settings.autoMemoryDirectory.trim() : '';
  if (dir.startsWith('~/')) return join(home, dir.slice(2));
  return dir.startsWith('/') ? dir : null;
}

export async function oldMemoryFolders(claude: string, home: string, project: string): Promise<string[]> {
  const custom = await customFolder(claude, home);
  return [join(claude, 'projects', project, 'memory'), ...(custom === null ? [] : [custom])];
}

export async function heldFolder(folders: readonly string[]): Promise<string | null> {
  for (const folder of folders) if ((await treeStateAsAgent(folder)) === 'holds') return folder;
  return null;
}
