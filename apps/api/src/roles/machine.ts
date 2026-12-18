import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import { mayMachine, type AccessReader } from './access.js';

export type MachineGate = (session: Session, id: string) => Promise<void>;

export const machineGate =
  (access: AccessReader): MachineGate =>
  async (session, id) => {
    if (!mayMachine(await access(session), id)) throw new ApiError('no such server', 404);
  };
