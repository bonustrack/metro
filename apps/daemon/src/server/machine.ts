import type { IncomingMessage, ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { sessionRoute } from '@metro-labs/http/api-http';
import { localPort, publicBaseUrl } from './address.js';
import { diskInfo } from './disk.js';
import { machineUsage } from './machine-usage.js';
import { claudeDir } from '../claude/files.js';
import { METRO_VERSION } from '@metro-labs/core/version';
import { agentsDir } from '../agents/files.js';
import { localOwner } from '../agents/file-admin.js';

const PATH = '/api/server';
const USAGE_PATH = '/api/server/usage';

export interface MachineApiDeps {
  startedAt?: string;
}

const bootedAt = new Date(Date.now() - process.uptime() * 1000).toISOString();

export async function machineInfo(startedAt = bootedAt): Promise<Record<string, unknown>> {
  const store = process.env.METRO_RUNTIME_STORE?.trim() ?? '';
  return {
    disk: await diskInfo(),
    version: METRO_VERSION,
    owner: localOwner(),
    hostname: hostname(),
    platform: process.platform,
    arch: process.arch,
    port: localPort(),
    publicUrl: publicBaseUrl(),
    uptimeSeconds: Math.round(process.uptime()),
    startedAt,
    bun: process.versions.bun ?? null,
    agentsDir: agentsDir(),
    claudeDir: claudeDir(),
    runtimeStore: store === '' ? null : store,
  };
}

export function handleMachineRequest(req: IncomingMessage, res: ServerResponse, deps: MachineApiDeps): boolean {
  return sessionRoute(req, res, { methods: { [PATH]: ['GET'], [USAGE_PATH]: ['GET'] }, admin: false, label: 'machine-api' }, async (_session, path) => (path === USAGE_PATH ? machineUsage() : machineInfo(deps.startedAt)));
}
