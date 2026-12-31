import { statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { errMsg, log } from '@metro-labs/core/log';

interface Disk {
  path: string;
  totalBytes: number;
  freeBytes: number;
}

export async function diskInfo(path = homedir()): Promise<Disk | null> {
  try {
    const s = await statfs(path);
    return { path, totalBytes: s.bsize * s.blocks, freeBytes: s.bsize * s.bavail };
  } catch (err) {
    log.warn({ err: errMsg(err), path }, 'machine: could not read the disk');
    return null;
  }
}
