import type { RunnerSetup } from '@metro-labs/core/runner-link';
import { routeModels, runnerModel } from '@metro-labs/inference/model-config';
import { readRunnerKey } from '../agents/runner-key.js';
import { agentsDir } from '../agents/files.js';
import { permissionMode, systemPrompt } from '../claude/setup.js';
import { effectiveSetup } from '../gateway/effective.js';
import { RunnerSpawner } from './runner-spawner.js';
import { TranscriptSink } from './transcripts.js';

export function runnerSetup(): RunnerSetup {
  const setup = effectiveSetup();
  const prompt = systemPrompt();
  return { model: runnerModel(setup), models: routeModels(setup), mode: permissionMode(), prompt: prompt === '' ? null : prompt };
}

export const runnerSpawner = (transcripts: () => string): RunnerSpawner =>
  new RunnerSpawner({ key: () => readRunnerKey(agentsDir()), setup: runnerSetup, sink: new TranscriptSink(transcripts) });
