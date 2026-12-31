import { readFile } from 'node:fs/promises';
import { cpus, freemem, totalmem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { memoryOf } from '../claude/memory-guard.js';
import { diskInfo } from './disk.js';

const WINDOW_MS = 500;
const KIB = 1024;

export interface CpuTimes {
  busy: number;
  total: number;
}

export interface MachineUsage {
  cpu: number | null;
  memory: number | null;
  disk: number | null;
}

function cpuTimes(): CpuTimes {
  let busy = 0;
  let total = 0;
  for (const { times } of cpus()) {
    const working = times.user + times.nice + times.sys + times.irq;
    busy += working;
    total += working + times.idle;
  }
  return { busy, total };
}

const percent = (part: number, whole: number): number | null => (whole > 0 ? Math.round(Math.min(1, Math.max(0, part / whole)) * 100) : null);

export const cpuPercent = (before: CpuTimes, after: CpuTimes): number | null => percent(after.busy - before.busy, after.total - before.total);

async function memoryPercent(): Promise<number | null> {
  const known = memoryOf(await readFile('/proc/meminfo', 'utf8').catch(() => ''));
  const { total, free } = known === null ? { total: totalmem(), free: freemem() } : { total: known.total * KIB, free: known.free * KIB };
  return percent(total - free, total);
}

async function measure(): Promise<MachineUsage> {
  const before = cpuTimes();
  await sleep(WINDOW_MS);
  const cpu = cpuPercent(before, cpuTimes());
  const [memory, disk] = await Promise.all([memoryPercent(), diskInfo()]);
  return { cpu, memory, disk: disk === null ? null : percent(disk.totalBytes - disk.freeBytes, disk.totalBytes) };
}

let running: Promise<MachineUsage> | null = null;

export function machineUsage(): Promise<MachineUsage> {
  running ??= measure().finally(() => { running = null; });
  return running;
}
