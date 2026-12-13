import { filled, isRecord } from '../read.js';
import { daemonBase, daemonHost, refuseNoServer } from '../auth/daemon.js';

export interface ModeInfo {
  mode: 'local';
  owner: string | null;
  version: string | null;
  stopped: boolean;
}

export function toMode(body: unknown): ModeInfo | null {
  if (!isRecord(body)) return null;
  if (body.mode !== 'local') return null;
  return {
    mode: 'local',
    owner: filled(body.owner),
    version: filled(body.version),
    stopped: body.stopped === true,
  };
}

export async function fetchMode(base = daemonBase(), signal?: AbortSignal): Promise<ModeInfo> {
  refuseNoServer(base);
  let res: Response;
  try {
    res = await fetch(`${base}/api/mode`, { signal });
  } catch {
    throw new Error(
      `Metro did not answer at ${daemonHost(base)}. Is it running, and can you reach it?`,
    );
  }
  const info = toMode(await res.json().catch(() => null));
  if (!res.ok || info === null)
    throw new Error(`${daemonHost(base)} did not answer like a Metro daemon.`);
  return info;
}
