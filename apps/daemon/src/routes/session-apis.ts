import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleSessionApiRequest } from './session.js';
import { handleApprovalsRequest } from '../approvals/api.js';
import { handleAgentApiRequest, type AgentApiDeps } from '../agents/api.js';
import { handleEnrollRequest, type EnrollApiDeps } from '../connectors/enroll-api.js';
import { handleClaudeRequest, type ClaudeApiDeps } from '../claude/api.js';
import type { ModeInfo } from '@metro-labs/http/mode-api';
import { handleBundleRequest, type BundleApiDeps } from '../agents/bundle.js';
import { handleUpdateRequest, type UpdateApiDeps } from '../server/update.js';
import { handleControlRequest, type ControlApiDeps } from '../server/control.js';
import { handleOwnerRequest, type OwnerApiDeps } from '../server/owner.js';
import { handleMachineRequest, type MachineApiDeps } from '../server/machine.js';
import { handleModelRequest, type ModelApiDeps } from '../gateway/model-api.js';
import { handleTerminalRequest, type TerminalApiDeps } from '../terminal/api.js';
import { handleSchedulesRequest } from '../agent-user/schedules-api.js';
import { handleFilesRequest } from '../agent-user/files-api.js';
import { handleVoiceRequest } from '../voice/api.js';
import { handleRunEventsRequest } from '../monitor/run-events.js';
import { handleChatRequest, type ChatApiDeps } from '../chat/api.js';
import { handleChatFileRequest } from '../chat/files-api.js';
import { handleRunnerLoginRequest, type RunnerLoginDeps } from '../chat/runner-login-api.js';

export interface SessionApis {
  agentApi?: AgentApiDeps;
  bundleApi?: BundleApiDeps;
  updateApi?: UpdateApiDeps;
  controlApi?: ControlApiDeps;
  ownerApi?: OwnerApiDeps;
  runnerLoginApi?: RunnerLoginDeps;
  machineApi?: MachineApiDeps;
  modelApi?: ModelApiDeps;
  gateway?: (req: IncomingMessage, res: ServerResponse) => boolean;
  terminalApi?: TerminalApiDeps;
  claudeApi?: ClaudeApiDeps;
  enrollApi?: EnrollApiDeps;
  chatApi?: ChatApiDeps;
  mode?: () => ModeInfo;
  agentEndpoints?: (req: IncomingMessage, res: ServerResponse) => boolean;
}

const when = <T>(dep: T | undefined, run: (dep: T) => boolean): (() => boolean)[] =>
  dep === undefined ? [] : [() => run(dep)];

export function handleSessionApis(
  req: IncomingMessage,
  res: ServerResponse,
  apis: SessionApis,
): boolean {
  const routes: (() => boolean)[] = [
    () => handleSessionApiRequest(req, res),
    () => handleRunEventsRequest(req, res),
    () => handleApprovalsRequest(req, res),
    ...when(apis.chatApi, (d) => handleChatRequest(req, res, d)),
    ...when(apis.chatApi, (d) => handleChatFileRequest(req, res, d)),
    ...when(apis.enrollApi, (d) => handleEnrollRequest(req, res, d)),
    ...when(apis.bundleApi, (d) => handleBundleRequest(req, res, d)),
    ...when(apis.updateApi, (d) => handleUpdateRequest(req, res, d)),
    ...when(apis.controlApi, (d) => handleControlRequest(req, res, d)),
    () => handleSchedulesRequest(req, res),
    () => handleFilesRequest(req, res),
    () => handleVoiceRequest(req, res),
    ...when(apis.ownerApi, (d) => handleOwnerRequest(req, res, d)),
    ...when(apis.runnerLoginApi, (d) => handleRunnerLoginRequest(req, res, d)),
    ...when(apis.machineApi, (d) => handleMachineRequest(req, res, d)),
    ...when(apis.modelApi, (d) => handleModelRequest(req, res, d)),
    ...when(apis.terminalApi, (d) => handleTerminalRequest(req, res, d)),
    ...when(apis.claudeApi, (d) => handleClaudeRequest(req, res, d)),
    ...when(apis.agentApi, (d) => handleAgentApiRequest(req, res, d)),
  ];
  return routes.some((run) => run());
}
