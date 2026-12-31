import type { SessionApis } from './session-apis.js';
import type { ModeInfo } from '@metro-labs/http/mode-api';
import { METRO_VERSION } from '@metro-labs/core/version';
import { localListAgents, localOwner, setLocalOwner } from '../agents/file-admin.js';
import type { PrivateSpent } from '../gateway/private-usage.js';
import { boxGatewayHandler } from '../gateway/relay.js';
import type { WorkerSide } from '../gateway/worker-side.js';

export interface LocalModeDeps {
  restart: () => void;
  chatsWorking?: () => boolean;
  chatAskers?: (chat: string) => string[];
  workers?: WorkerSide;
  privateChat?: (chat: string) => boolean;
  privateSpent?: PrivateSpent;
  stop: () => void;
  liveEvents?: (on: boolean) => void;
  runner?: () => boolean;
}

export function localSessionApis(deps: LocalModeDeps): SessionApis {
  return {
    agentApi: { listAgents: localListAgents },
    enrollApi: { owner: () => localOwner() },
    claudeApi: { liveEvents: deps.liveEvents },
    updateApi: { restart: deps.restart, busy: deps.chatsWorking },
    controlApi: { restart: deps.restart, stop: deps.stop },
    ownerApi: { setOwner: setLocalOwner },
    machineApi: {},
    modelApi: deps.runner === undefined ? {} : { runner: deps.runner },
    gateway: boxGatewayHandler(deps.chatAskers, deps.privateChat, deps.privateSpent, deps.workers),
    terminalApi: {},
    mode: (): ModeInfo => ({ mode: 'local', owner: localOwner(), version: METRO_VERSION }),
  };
}
