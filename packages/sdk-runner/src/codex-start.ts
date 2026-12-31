import { spawn } from 'node:child_process';
import { chatModelText, supportsPersistent } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import { codexThreadOf } from '@metro-labs/core/session-paths';
import type { ChatChoice } from './chat-headers.js';
import { codexEffort, type CodexPlaces, type CodexSettings } from './codex-config.js';
import type { CodexChild, CodexRpc } from './codex-rpc.js';
import { idOf } from './codex-turn.js';

const CLIENT = { name: 'metro-chat', title: 'Metro', version: '0.1.0' };

export const startCodex = (bin: string, places: CodexPlaces, env: NodeJS.ProcessEnv): CodexChild => spawn(bin, ['app-server'], { cwd: places.work, env, stdio: ['pipe', 'pipe', 'pipe'] });

interface Opened {
  thread: string;
  resumed: boolean;
}

async function resumedThread(rpc: CodexRpc, thread: string, places: CodexPlaces, instructions: string): Promise<string | null> {
  try {
    return idOf((await rpc.request('thread/resume', { threadId: thread, cwd: places.work, developerInstructions: instructions, excludeTurns: true })).thread) ?? thread;
  } catch (err) {
    log.warn({ err: errMsg(err) }, "codex: the chat's thread could not be resumed, so a new one starts from the chat's visible messages");
    return null;
  }
}

export async function openThread(rpc: CodexRpc, places: CodexPlaces, resume: string | null, instructions: string): Promise<Opened> {
  await rpc.request('initialize', { clientInfo: CLIENT, capabilities: null });
  rpc.notify('initialized');
  const known = codexThreadOf(resume);
  const resumed = known === null ? null : await resumedThread(rpc, known, places, instructions);
  const thread = resumed ?? idOf((await rpc.request('thread/start', { cwd: places.work, developerInstructions: instructions })).thread);
  if (thread === null) throw new Error('Codex started no thread');
  return { thread, resumed: resumed !== null };
}

export function choiceParams(choice: ChatChoice, settings: Pick<CodexSettings, 'pick' | 'effort'>): Record<string, unknown> {
  const own = settings.pick;
  const pick = choice.model ?? own;
  const same = pick.connection === own.connection && pick.model === own.model;
  const astra = supportsPersistent(pick.model);
  const selected = choice.effort === 'persistent' && !astra ? null : choice.effort;
  const effort = codexEffort(selected ?? settings.effort ?? (astra ? 'low' : null));
  return { model: same ? pick.model : chatModelText(pick), ...(effort === null ? {} : { effort }) };
}
