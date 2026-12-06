import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { skillUseOf } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { MEMORY_WRITER_META } from '@metro-labs/http/mcp-server-protocol';
import { MEMORY_COMMANDS } from '@metro-labs/http/mcp-server-tools';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { DeliveryIdentity } from '@metro-labs/connectors/db/connector-delivery';
import { failureText } from '@metro-labs/connectors/db/errors';
import { notMoved, type Actor } from '@metro-labs/connectors/memory-model';
import { MemoryRefusal, targetOf } from './memory-paths.js';
import { searchMemory } from './memory-search.js';
import type { MemoryService, MemoryUseKind } from './memory-store.js';
import { viewFolder, viewNote, type MemoryScope } from './memory-view.js';
import { createNote, deleteOne, insertInNote, renameOne, replaceInNote, type WriteScope } from './memory-writes.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

type Command = (typeof MEMORY_COMMANDS)[number];
type Args = Record<string, unknown>;
type Outcome = 'ok' | 'refused' | 'limited' | 'failed';

const READS: ReadonlySet<Command> = new Set(['view', 'search']);

const WRITES: Record<Exclude<Command, 'view' | 'search'>, (scope: WriteScope, args: Args) => Promise<string>> = {
  create: createNote,
  str_replace: replaceInNote,
  insert: insertInNote,
  delete: deleteOne,
  rename: renameOne,
};

const commandOf = (raw: unknown): Command | null => MEMORY_COMMANDS.find((command) => command === raw) ?? null;

const unknownCommand = (raw: unknown): string => `Error: unknown command${typeof raw === 'string' ? ` ${raw.slice(0, 32)}` : ''}. The commands are ${MEMORY_COMMANDS.join(', ')}.`;

function actorOf(identity: DeliveryIdentity, params: Record<string, unknown>): Actor {
  const { thread } = skillUseOf(params);
  if (isTokenIdentity(identity)) return { kind: 'agent', by: null, origin: 'key', token: identity.tokenId, thread };
  const meta = isRecord(params._meta) ? params._meta : {};
  return { kind: meta[MEMORY_WRITER_META] === 'routine' ? 'routine' : 'agent', by: null, origin: 'box', token: null, thread };
}

async function view(scope: MemoryScope, args: Args): Promise<string> {
  const target = targetOf(args.path);
  return target.kind === 'note' ? viewNote(scope, target, args.view_range) : viewFolder(scope, target);
}

async function run(scope: MemoryScope, command: Command, args: Args, actor: Actor): Promise<string> {
  if (command === 'view') return view(scope, args);
  if (command === 'search') return searchMemory(scope, args);
  return WRITES[command]({ ...scope, actor }, args);
}

const limited = (memory: MemoryService, kind: MemoryUseKind): string =>
  `Error: this agent used memory for more than ${String(memory.limit(kind))} ${kind === 'read' ? 'reads' : 'writes'} in the last minute on this server. Wait a minute, then try again.`;

async function answer(memory: MemoryService, identity: DeliveryIdentity, command: Command, params: Record<string, unknown>): Promise<{ result: ToolResult; outcome: Outcome }> {
  const kind: MemoryUseKind = READS.has(command) ? 'read' : 'write';
  if (!memory.take(identity.agent, kind)) return { result: errorResult(limited(memory, kind)), outcome: 'limited' };
  if (!(await memory.isSetUp(identity.owner, identity.agent))) return { result: errorResult(notMoved().message), outcome: 'refused' };
  const args = isRecord(params.arguments) ? params.arguments : {};
  try {
    const text = await run({ memory, owner: identity.owner, agent: identity.agent }, command, args, actorOf(identity, params));
    return { result: { content: [textBlock(text)] }, outcome: 'ok' };
  } catch (err) {
    if (err instanceof MemoryRefusal || err instanceof ApiError) return { result: errorResult(err.message), outcome: 'refused' };
    throw err;
  }
}

const FAILED = 'Metro could not run this right now. Try again in a few minutes.';

async function answered(memory: MemoryService, identity: DeliveryIdentity, command: Command, params: Record<string, unknown>): Promise<{ result: ToolResult; outcome: Outcome }> {
  try {
    return await answer(memory, identity, command, params);
  } catch (err) {
    log.warn({ agent: identity.agent, command, err: failureText(err) }, 'mcp: a memory call failed');
    return { result: errorResult(FAILED), outcome: 'failed' };
  }
}

export async function runMemoryTool(memory: MemoryService, identity: DeliveryIdentity, params: Record<string, unknown>): Promise<ToolResult> {
  const started = Date.now();
  const raw = isRecord(params.arguments) ? params.arguments.command : undefined;
  const command = commandOf(raw);
  const done = command === null ? { result: errorResult(unknownCommand(raw)), outcome: 'refused' } : await answered(memory, identity, command, params);
  log.info({ agent: identity.agent, command: command ?? 'unknown', outcome: done.outcome, ms: Date.now() - started }, 'mcp: memory');
  return done.result;
}
