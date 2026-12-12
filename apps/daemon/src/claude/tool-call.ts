import { createReadStream, existsSync, readdirNames } from '../agent-user/agent-fs.js';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { completedCall, noteToolLine, parseLines, type ToolCall } from '@metro-labs/core/transcript';
import { claudeDir, projectDir, PROJECT_RE, safeName, SESSION_RE } from './files.js';

const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;

function transcriptFiles(root: string, session: string): string[] {
  const workers = join(root, session, 'subagents');
  const extra = existsSync(workers) ? readdirNames(workers).filter((name) => name.endsWith('.jsonl')).map((name) => join(workers, name)) : [];
  return [join(root, `${session}.jsonl`), ...extra].filter((path) => existsSync(path));
}

async function scanForCall(path: string, toolUse: string): Promise<Partial<ToolCall>> {
  const found: Partial<ToolCall> = {};
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes(toolUse)) continue;
    const parsed = parseLines(line)[0];
    if (parsed !== undefined) noteToolLine(found, parsed, toolUse);
    if (found.name !== undefined && found.result !== undefined) break;
  }
  return found;
}

function projectHolding(session: string, dir: string): string | null {
  const root = join(dir, 'projects');
  if (!existsSync(root)) return null;
  return readdirNames(root).find((name) => PROJECT_RE.test(name) && existsSync(join(root, name, `${session}.jsonl`))) ?? null;
}

export async function readToolCall(project: string | null, session: string, toolUse: string, dir = claudeDir()): Promise<ToolCall | null> {
  const id = safeName(session, SESSION_RE, 'session id');
  const holder = project ?? projectHolding(id, dir);
  if (holder === null) return null;
  const root = projectDir(holder, dir);
  const wanted = safeName(toolUse, TOOL_USE_RE, 'tool call id');
  for (const path of transcriptFiles(root, id)) {
    const found = await scanForCall(path, wanted);
    if (found.name !== undefined) return completedCall(found.name, found);
  }
  return null;
}
