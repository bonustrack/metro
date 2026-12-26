import { readFileSync } from 'node:fs';
import { errMsg, log } from '@metro-labs/core/log';
import { runCommand } from '../agent-user/agent-async.js';
import { AGENT_NAME, asAgent } from '../agent-user/user.js';

const MIB = 1024;
const RESERVE_MIN = 768 * MIB;
const RESERVE_MAX = 2048 * MIB;
const VICTIM_MIN = 256 * MIB;
const QUIET_MS = 1_000;
const TIGHT_MS = 250;
const LIST_MS = 5_000;
const LIMITS = { timeoutMs: LIST_MS, outputMax: 8 * 1024 * 1024 };
const PS = ['-eo', 'pid=,pgid=,user:32=,rss=,args='] as const;
const ROW_RE = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/;
const PROTECTED_RE = /claude-agent-sdk|sdk-runner\/src\/|\/@stage-labs\/metro\/|\btmux\b|\bpostgres\b/;

export interface MemoryView {
  total: number;
  free: number;
}

export interface ProcessGroup {
  group: number;
  rss: number;
  command: string;
}

export function memoryOf(meminfo: string): MemoryView | null {
  const read = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(meminfo)?.[1] ?? NaN);
  const total = read('MemTotal');
  const free = read('MemAvailable');
  return Number.isFinite(total) && Number.isFinite(free) && total > 0 ? { total, free } : null;
}

export const reserveOf = (total: number): number => Math.min(RESERVE_MAX, Math.max(RESERVE_MIN, Math.floor(total * 0.15)));

interface Row {
  group: number;
  owner: string;
  rss: number;
  command: string;
}

function rowsOf(ps: string): Row[] {
  return ps.split('\n').flatMap((line) => {
    const [, , group = '', owner = '', rss = '', command = ''] = ROW_RE.exec(line) ?? [];
    return group === '' ? [] : [{ group: Number(group), owner, rss: Number(rss), command }];
  });
}

export function largestGroup(ps: string, user: string): ProcessGroup | null {
  const groups = new Map<number, ProcessGroup & { kept: boolean; top: number }>();
  for (const { group, owner, rss, command } of rowsOf(ps)) {
    const known = groups.get(group) ?? { group, rss: 0, command: '', kept: false, top: -1 };
    known.rss += rss;
    known.kept ||= owner !== user || PROTECTED_RE.test(command);
    if (rss > known.top) Object.assign(known, { top: rss, command });
    groups.set(group, known);
  }
  const [largest] = [...groups.values()].filter((one) => !one.kept && one.group > 1 && one.rss >= VICTIM_MIN).sort((a, b) => b.rss - a.rss);
  return largest === undefined ? null : { group: largest.group, rss: largest.rss, command: largest.command };
}

export interface MemoryGuardDeps {
  read: () => MemoryView | null;
  list: () => Promise<string>;
  kill: (group: number) => Promise<void>;
  user: string;
}

export async function guardOnce(deps: MemoryGuardDeps): Promise<'fine' | 'near' | 'ended' | 'stuck'> {
  const memory = deps.read();
  if (memory === null) return 'fine';
  const reserve = reserveOf(memory.total);
  if (memory.free >= reserve) return memory.free < reserve * 2 ? 'near' : 'fine';
  const victim = largestGroup(await deps.list(), deps.user);
  if (victim === null) return 'stuck';
  await deps.kill(victim.group);
  log.warn({ freeMb: Math.round(memory.free / MIB), totalMb: Math.round(memory.total / MIB), endedMb: Math.round(victim.rss / MIB), program: victim.command.split(/\s/)[0]?.split('/').at(-1) }, "memory: this server was almost out of memory, so Metro ended the agent's largest command before the whole server went down");
  return 'ended';
}

const realDeps: MemoryGuardDeps = {
  read: () => memoryOf(readFileSync('/proc/meminfo', 'utf8')),
  list: async () => (await runCommand(['ps', [...PS]], 'ps', LIMITS)).stdout.toString('utf8'),
  kill: async (group) => {
    const ran = await runCommand(asAgent('kill', ['-s', 'KILL', '--', `-${String(group)}`]), 'kill', LIMITS);
    if (ran.status !== 0) throw new Error(`the largest command could not be ended: ${ran.stderr || `exit ${String(ran.status)}`}`);
  },
  user: AGENT_NAME,
};

export function startMemoryGuard(deps: MemoryGuardDeps = realDeps): () => void {
  let stopped = false;
  let stuck = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = (): void => {
    guardOnce(deps)
      .then((state) => {
        if (state === 'stuck' && !stuck) log.warn('memory: this server is almost out of memory and no command of the agent is large enough to end');
        stuck = state === 'stuck';
        return state === 'fine' || state === 'stuck' ? QUIET_MS : TIGHT_MS;
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'memory: the memory of this server could not be checked');
        return LIST_MS;
      })
      .then((ms) => {
        if (stopped) return;
        timer = setTimeout(tick, ms);
        timer.unref();
      })
      .catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'memory: the memory guard stopped'); });
  };
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
