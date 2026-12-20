import type { ChatEffort, ChatModel } from '@metro-labs/core/chat';
import { EFFORT_DEFAULTS } from '@metro-labs/core/effort';
import { CODEX_RUNTIME, type CodexSetup, type RunnerSetup } from '@metro-labs/core/runner-link';
import { connectionOf, primaryRoute, routeModels, runnerModel, type ModelSetup } from '@metro-labs/inference/model-config';
import { readRunnerKey } from '../agents/runner-key.js';
import { agentsDir } from '../agents/files.js';
import { permissionMode, systemPrompt } from '../claude/setup.js';
import { effectiveSetup } from '../gateway/effective.js';
import type { TurnInput } from './queue.js';
import { RunnerSpawner } from './runner-spawner.js';
import { TranscriptSink } from './transcripts.js';

export function runnerSetup(): RunnerSetup {
  const setup = effectiveSetup();
  const prompt = systemPrompt();
  return { model: runnerModel(setup), models: routeModels(setup), mode: permissionMode(), prompt: prompt === '' ? null : prompt };
}

function codexPick(model: ChatModel | null | undefined, setup: ModelSetup): ChatModel | null {
  if (model !== undefined && model !== null) return connectionOf(setup, model.connection)?.provider === 'codex' ? model : null;
  const route = primaryRoute(setup);
  return route?.connection.provider === 'codex' ? { connection: route.connection.id, model: route.model } : null;
}

function routeEffort(setup: ModelSetup): ChatEffort | null {
  const main = setup.effort?.main ?? EFFORT_DEFAULTS.main;
  return main === 'asked' ? null : main;
}

export function codexSetupFor(input: Pick<TurnInput, 'model'>, setup: ModelSetup = effectiveSetup()): CodexSetup | null {
  const pick = codexPick(input.model, setup);
  const effort = routeEffort(setup);
  return pick === null ? null : { runtime: CODEX_RUNTIME, pick, ...(effort === null ? {} : { effort }) };
}

export const runnerSpawner = (transcripts: () => string): RunnerSpawner =>
  new RunnerSpawner({ key: () => readRunnerKey(agentsDir()), setup: runnerSetup, sink: new TranscriptSink(transcripts) });
