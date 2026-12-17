import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { nextRun, type RoutineRule } from '@metro-labs/core/routine';
import { keysOf } from '../chats/read.js';
import { addMemoryRoutine, agentsWithoutMemoryRoutine, type WaitingAgent } from '../db/memory-routines.js';
import type { RoutineRow } from '../db/routines.js';
import { sealField, type RoutinesDeps } from './runs.js';

export const MEMORY_TITLE = 'Memory';

export const MEMORY_PROMPT = [
  'Run your memory routine now: call the memory_routine tool once and wait for its answer.',
  'Then answer in a few lines with what it reported.',
  'If you have no tool named memory_routine, do nothing else and answer only this:',
  "This agent's server needs a Metro update before it can run its memory routine from metro.box. Until then, the server still runs it by itself.",
].join(' ');

const MINUTES = 60;

export function memoryRule(agent: string): RoutineRule {
  let sum = 0;
  for (const char of agent) sum += char.charCodeAt(0);
  return { every: 'day', hour: 0, minute: sum % MINUTES, zone: 'UTC' };
}

function rowOf(deps: RoutinesDeps, agent: WaitingAgent, now: number): RoutineRow {
  const keys = keysOf(deps);
  const id = newId();
  const rule = memoryRule(agent.id);
  return {
    id,
    owner: agent.owner,
    agent: agent.id,
    createdBy: agent.maker,
    title: sealField(keys, agent.owner, id, 'title', MEMORY_TITLE),
    prompt: sealField(keys, agent.owner, id, 'prompt', MEMORY_PROMPT),
    rule: JSON.stringify(rule),
    enabled: true,
    paused: null,
    nextAt: nextRun(rule, now),
    lastAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function addMemoryRoutines(deps: RoutinesDeps): Promise<number> {
  const db = deps.db();
  const now = deps.now();
  let made = 0;
  for (const agent of await agentsWithoutMemoryRoutine(db)) {
    try {
      const row = rowOf(deps, agent, now);
      if (!(await addMemoryRoutine(db, row, new Date(now).toISOString()))) continue;
      made += 1;
      log.info({ routine: row.id, agent: agent.id }, 'routines: the memory routine of an agent was added');
    } catch (err) {
      log.warn({ agent: agent.id, err: errMsg(err) }, 'routines: the memory routine of an agent could not be added');
    }
  }
  return made;
}
