import type { ToolResult } from '@metro-labs/core/stations/types';
import { errResult, ok } from '../mcp/ctx.js';
import { currentText, FILE_MAX, pathIn, removeAs, writeAs, type Failed } from './files.js';
import type { ComputerHost } from './host.js';
import { patchedText } from './patch-match.js';
import { parsePatch, type PatchOp } from './patch-parse.js';

type Overlay = Map<string, string | null>;

interface Change {
  mark: 'A' | 'M' | 'D';
  path: string;
}

interface Plan {
  overlay: Overlay;
  changes: Change[];
}

const TOOL = 'apply_patch';

async function textNow(host: ComputerHost, plan: Plan, path: string): Promise<string | Failed> {
  if (!plan.overlay.has(path)) return currentText(host, TOOL, path);
  const text = plan.overlay.get(path);
  return typeof text === 'string' ? text : { failed: `${TOOL}: ${path} is deleted earlier in this patch` };
}

function keep(plan: Plan, path: string, text: string): string | null {
  if (Buffer.byteLength(text, 'utf8') > FILE_MAX) return `${TOOL}: ${path} would be over ${String(FILE_MAX)} bytes`;
  plan.overlay.set(path, text);
  return null;
}

async function planUpdate(host: ComputerHost, plan: Plan, path: string, op: Extract<PatchOp, { kind: 'update' }>): Promise<string | null> {
  const text = await textNow(host, plan, path);
  if (typeof text !== 'string') return text.failed;
  const next = patchedText(text, op.chunks);
  if (typeof next !== 'string') return `${TOOL}: a hunk of ${path} does not match: ${next.failed}`;
  const dest = op.moveTo === null ? path : pathIn(host.home, op.moveTo);
  if (dest === null) return `${TOOL}: the Move to path of ${path} is not a path`;
  if (dest !== path) plan.overlay.set(path, null);
  plan.changes.push({ mark: 'M', path: dest });
  return keep(plan, dest, next);
}

async function planOp(host: ComputerHost, plan: Plan, op: PatchOp): Promise<string | null> {
  const path = pathIn(host.home, op.path);
  if (path === null) return `${TOOL}: ${op.path} is not a path`;
  if (op.kind === 'update') return planUpdate(host, plan, path, op);
  if (op.kind === 'add') {
    plan.changes.push({ mark: 'A', path });
    return keep(plan, path, op.content);
  }
  const text = await textNow(host, plan, path);
  if (typeof text !== 'string') return text.failed;
  plan.overlay.set(path, null);
  plan.changes.push({ mark: 'D', path });
  return null;
}

async function written(host: ComputerHost, plan: Plan): Promise<{ done: string[]; failed: string | null }> {
  const done: string[] = [];
  const entries = [...plan.overlay].sort((a, b) => Number(a[1] === null) - Number(b[1] === null));
  for (const [path, text] of entries) {
    const result = text === null ? await removeAs(host, TOOL, path) : await writeAs(host, TOOL, path, text);
    if (result !== null && typeof result !== 'string') return { done, failed: result.failed };
    done.push(`${text === null ? 'removed' : 'wrote'} ${path}`);
  }
  return { done, failed: null };
}

export async function applyPatchTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  if (typeof args.input !== 'string') return errResult(`${TOOL}: input must be the whole patch, as text, from *** Begin Patch to *** End Patch`);
  const ops = parsePatch(args.input);
  if (typeof ops === 'string') return errResult(`${TOOL}: ${ops}; nothing changed`);
  const plan: Plan = { overlay: new Map(), changes: [] };
  for (const op of ops) {
    const problem = await planOp(host, plan, op);
    if (problem !== null) return errResult(`${problem}; nothing changed`);
  }
  const { done, failed } = await written(host, plan);
  if (failed !== null) return errResult(`${failed}\nThe patch was applied only in part. Already done: ${done.length === 0 ? 'nothing' : done.join(', ')}`);
  return ok(`Success. Updated the following files:\n${plan.changes.map((change) => `${change.mark} ${change.path}`).join('\n')}`);
}
