import { boxesOf, serverLabel, type BoxServer, type Server, type ServerStatus } from '@metro-labs/client/api/servers';
import type { MachineTab, Selection } from '@metro-labs/client/selection';

export interface MachineState {
  text: string;
  tone: 'success' | 'danger' | 'secondary';
}

export const machineName = (server: Pick<BoxServer, 'host'>): string => server.host.split('.')[0] ?? server.host;

export const machineAt = (id: string, tab?: MachineTab): Selection => ({ kind: 'machine', id, ...(tab === undefined ? {} : { tab }) });

export const machinesOf = (servers: Server[]): BoxServer[] => boxesOf(servers).filter((server) => server.machine);

export const machineIn = (servers: Server[], id: string): BoxServer | undefined => boxesOf(servers).find((server) => server.id === id || server.slug === id);

export function machineState(state: ServerStatus['state'] | undefined): MachineState | null {
  if (state === undefined) return null;
  if (state === 'live') return { text: 'Online', tone: 'success' };
  if (state === 'updating') return { text: 'Updating', tone: 'secondary' };
  return state === 'stopped' ? { text: 'Stopped', tone: 'danger' } : { text: 'Offline', tone: 'danger' };
}

export const usedBy = (server: Server): string => `Used by ${serverLabel(server)}`;
