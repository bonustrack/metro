import type { ChatEffort, ChatModel } from '@metro-labs/core/chat';
import { EFFORT_DEFAULTS } from '@metro-labs/core/effort';
import { AGY_RUNTIME, CODEX_RUNTIME, type RunnerRuntime, type RunnerSetup, type RuntimeSetup } from '@metro-labs/core/runner-link';
import { connectionOf, primaryRoute, routeModels, runnerModel, type ModelSetup } from '@metro-labs/inference/model-config';
import { readRunnerKey } from '../agents/runner-key.js';
import { agentsDir } from '../agents/files.js';
import { permissionMode, systemPrompt } from '../claude/setup.js';
import { effectiveSetup } from '../gateway/effective.js';
import type { TurnInput } from './queue.js';
import { AgentFilesCache, type AgentFiles } from './runner-agent-files.js';
import { RunnerSpawner } from './runner-spawner.js';
import { TranscriptSink } from './transcripts.js';

const agentFiles = new AgentFilesCache();

export function runnerSetup(files: AgentFiles = agentFiles.current()): RunnerSetup {
  const setup = effectiveSetup();
  const prompt = systemPrompt();
  return {
    model: runnerModel(setup), models: routeModels(setup), mode: permissionMode(), prompt: prompt === '' ? null : prompt,
    ...(files.agents.length === 0 ? {} : { agents: files.agents }), ...(Object.keys(files.env).length === 0 ? {} : { env: files.env }),
  };
}

const RUNTIME_OF: Readonly<Record<string, RunnerRuntime>> = { codex: CODEX_RUNTIME, gemini: AGY_RUNTIME };

function pickOf(model: ChatModel | null | undefined, setup: ModelSetup): ChatModel | null {
  if (model !== undefined && model !== null) return model;
  const route = primaryRoute(setup);
  return route === null || route.model === '' ? null : { connection: route.connection.id, model: route.model };
}

function routeEffort(setup: ModelSetup): ChatEffort | null {
  const main = setup.effort?.main ?? EFFORT_DEFAULTS.main;
  return main === 'asked' ? null : main;
}

export function runtimeSetupFor(input: Pick<TurnInput, 'model'>, setup: ModelSetup = effectiveSetup()): RuntimeSetup | null {
  const pick = pickOf(input.model, setup);
  const provider = pick === null ? undefined : connectionOf(setup, pick.connection)?.provider;
  const name = provider === undefined ? undefined : RUNTIME_OF[provider];
  const effort = routeEffort(setup);
  return pick === null || name === undefined ? null : { name, pick, ...(effort === null ? {} : { effort }) };
}

export function runnerSpawner(transcripts: () => string): RunnerSpawner {
  agentFiles.current();
  return new RunnerSpawner({ key: () => readRunnerKey(agentsDir()), setup: () => runnerSetup(), sink: new TranscriptSink(transcripts) });
}
