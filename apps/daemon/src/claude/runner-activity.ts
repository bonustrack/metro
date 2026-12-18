import { join } from 'node:path';
import { parseRunnerActivity, type RunnerActivity } from '@metro-labs/core/runner-activity';
import { changeMark, readRangeAsync } from '../agent-user/agent-fs.js';

const MAX_BYTES = 65_536;

let kept: { path: string; mark: string; bytes: Buffer } | null = null;

async function statusBytes(path: string): Promise<Buffer> {
  const mark = changeMark(path);
  if (mark !== null && kept?.path === path && kept.mark === mark) return kept.bytes;
  const bytes = await readRangeAsync(path, 0, MAX_BYTES + 1);
  kept = mark === null ? null : { path, mark, bytes };
  return bytes;
}

export async function readAgentActivity(home: string): Promise<RunnerActivity | null> {
  try {
    const bytes = await statusBytes(join(home, '.metro', 'agent-status.json'));
    if (bytes.length > MAX_BYTES) return null;
    const raw: unknown = JSON.parse(bytes.toString('utf8'));
    return parseRunnerActivity(raw);
  } catch {
    return null;
  }
}
