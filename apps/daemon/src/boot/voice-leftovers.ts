import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { agentsDir } from '../agents/files.js';
import { leftoverNames, removeLeftoverFile } from './leftover-files.js';

const LEFTOVER_RE = /^voice\.json(?:\.tmp-[0-9]+)?$/;

export function removeVoiceLeftovers(dir = agentsDir()): number {
  const names = leftoverNames(dir, (name) => LEFTOVER_RE.test(name), 'voice: could not list the old voice settings');
  const removed = names.filter((name) => removeLeftoverFile(join(dir, name), 'voice: left the old voice settings alone, they are not a regular file', 'voice: could not remove the old voice settings')).length;
  if (removed > 0) log.info({ removed }, 'voice: removed the old voice settings, with their speech key');
  return removed;
}
