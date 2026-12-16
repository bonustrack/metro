import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import { mayMachine, type AccessReader } from './access.js';

export type MachineGate = (session: Session, id: string) => Promise<void>;

export const machineGate =
  (access: AccessReader): MachineGate =>
  async (session, id) => {
    if (!mayMachine(await access(session), id)) throw new ApiError('no such server', 404);
  };

export async function shownMachines<T>(access: AccessReader, session: Session, byId: Record<string, T>): Promise<Record<string, T>> {
  const mine = await access(session);
  return mine.admin ? byId : Object.fromEntries(Object.entries(byId).filter(([id]) => mayMachine(mine, id)));
}
