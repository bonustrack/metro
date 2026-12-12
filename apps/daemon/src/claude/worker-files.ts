import { join } from 'node:path';
import { WORKER_ID_RE, type ChatPart } from '@metro-labs/core/chat';
import { workerParts } from '@metro-labs/core/chat-worker';
import { existsSync, readdirNames, readRange, statSync } from '../agent-user/agent-fs.js';
import { parseLines } from '@metro-labs/core/transcript';
import { claudeDir, PROJECT_RE, SESSION_RE } from './files.js';

const WORKER_BYTES = 2_000_000;

const fitName = (name: string, re: RegExp): boolean => re.test(name) && name !== '.' && name !== '..';

function workerFile(dir: string, session: string, worker: string): string | null {
  const root = join(dir, 'projects');
  if (!existsSync(root)) return null;
  for (const project of readdirNames(root)) {
    if (!fitName(project, PROJECT_RE)) continue;
    const path = join(root, project, session, 'subagents', `agent-${worker}.jsonl`);
    if (existsSync(path)) return path;
  }
  return null;
}

export function readWorkerParts(session: string, worker: string, dir = claudeDir()): ChatPart[] | null {
  if (!fitName(session, SESSION_RE) || !WORKER_ID_RE.test(worker)) return null;
  const path = workerFile(dir, session, worker);
  if (path === null) return null;
  const size = statSync(path).size;
  const length = Math.min(WORKER_BYTES, size);
  const text = readRange(path, size - length, length).toString('utf8');
  return workerParts(parseLines(length < size ? text.slice(text.indexOf('\n') + 1) : text));
}
