import type { ModelSettings } from '@metro-labs/client/api/model';
import { providerLabel, routedConnection } from '@metro-labs/client/api/providers';
import type { Selection } from '@metro-labs/client/selection';

export type StepId = 'model' | 'hello';

export interface SetupStep {
  id: StepId;
  title: string;
  hint: string;
  done: boolean;
  target: Selection;
}

export interface SetupInput {
  name: string;
  project: string;
  serverId: string | null;
  model: ModelSettings | undefined;
  conversations: number | undefined;
  link?: string | null;
}

export interface Setup {
  steps: SetupStep[];
  done: number;
  open: SetupStep | null;
}

interface SetupRead {
  data: unknown;
  error: unknown;
}

export const modelReady = (model: ModelSettings): boolean => model.ready || (model.route !== null && model.reason === null);

function connectionName(model: ModelSettings): string {
  const conn = routedConnection(model);
  if (conn === undefined) return 'No model yet';
  return conn.label === '' ? providerLabel(conn.provider) : conn.label;
}

function modelStep(input: SetupInput, model: ModelSettings): SetupStep {
  const done = modelReady(model);
  const hint = done ? connectionName(model) : input.link ?? model.reason ?? `Pick the AI behind ${input.name}`;
  return { id: 'model', title: 'Choose a model', hint, done, target: { kind: 'model', project: input.project } };
}

function helloStep(input: SetupInput, conversations: number): SetupStep {
  return { id: 'hello', title: 'Say hello', hint: 'Send a first message to check it answers', done: conversations > 0, target: { kind: 'chat-new', ...(input.serverId === null ? {} : { agent: input.serverId }) } };
}

export function setupOf(input: SetupInput): Setup {
  const steps: SetupStep[] = [];
  if (input.model !== undefined) steps.push(modelStep(input, input.model));
  if (input.conversations !== undefined) steps.push(helloStep(input, input.conversations));
  return { steps, done: steps.filter((step) => step.done).length, open: steps.find((step) => !step.done) ?? null };
}

const stillReading = (read: SetupRead): boolean => read.data === undefined && read.error === null;

export const settledSetup = (input: SetupInput, reads: readonly SetupRead[]): Setup | undefined => (reads.some(stillReading) ? undefined : setupOf(input));
