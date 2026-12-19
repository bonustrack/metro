import { errMsg } from '@metro-labs/core/log';
import type { ComputerHost } from './host.js';
import { Capture, type Ran } from './run.js';

const ERR_MAX = 4096;

export interface Searched {
  out: Capture;
  err: Capture;
  ran: Ran;
}

export async function search(host: ComputerHost, tool: string, script: string, args: string[], outMax: number): Promise<Searched | string> {
  const out = new Capture(outMax);
  const err = new Capture(ERR_MAX);
  try {
    return { out, err, ran: await host.script(script, args, out, err) };
  } catch (e) {
    return `${tool}: could not run as the agent: ${errMsg(e)}`;
  }
}

export const lastSaid = (err: Capture): string => err.text().trim().split('\n').at(-1) ?? '';

export const unreadNote = (err: Capture): string => (err.total === 0 ? '' : `\n[some places could not be read by the agent: ${lastSaid(err)}]`);

export const WITH_LOCAL = 'PATH=$PATH:/usr/local/bin';
