import { describe, expect, test } from 'bun:test';
import { ApiError } from '@metro-labs/http/api-error';
import { removeJob } from '../src/agent-user/schedule-remove.ts';
import { listSchedules, type Runner } from '../src/agent-user/schedules.ts';
import type { AgentUser } from '../src/agent-user/user.ts';

const AGENT: AgentUser = { name: 'agent', uid: 1001, gid: 1001, home: '/home/agent' };

const DROP = '*/10 * * * * /home/agent/bin/wesh-new-drop /home/agent/bin/wesh-new-drop.md >> /home/agent/logs/wesh.log 2>&1';
const BRIEF = '0 * * * * /home/agent/bin/priority-briefing /home/agent/bin/priority-briefing.md';
const MEMORY = '0 0,12 * * * /home/agent/.metro/bin/memory-routine >> /home/agent/.metro/memory-routine.log 2>&1';
const TABLE = ['SHELL=/bin/bash', '# the drops', DROP, '', BRIEF, '# metro memory routine: begin', MEMORY, '# metro memory routine: end'];

const TIMERS = JSON.stringify([{ next: 1790380020000000, last: 0, unit: 'memory-daily.timer', activates: 'memory-daily.service' }]);
const SHOWN: Record<string, string> = {
  'systemctl list-timers --all --output=json --no-pager': TIMERS,
  'systemctl show memory-daily.timer --no-pager -pFragmentPath -pTimersCalendar -pTimersMonotonic': 'FragmentPath=/etc/systemd/system/memory-daily.timer\n',
  'systemctl show memory-daily.service --no-pager -pExecStart -pUser -pResult': 'ExecStart=\nUser=agent\nResult=success\n',
};

interface Box {
  runner: Runner;
  lines: () => string[];
  writes: () => number;
}

function box(table: string[], failRead = 0): Box {
  let text = `${table.join('\n')}\n`;
  let reads = 0;
  let writes = 0;
  const run: Runner['run'] = (file, args, input) => {
    if (file !== 'crontab') return { status: 0, stdout: SHOWN[[file, ...args].join(' ')] ?? '' };
    if (args[0] === '-l') {
      reads += 1;
      return reads === failRead ? { status: 2, stdout: '', stderr: 'crontab: permission denied' } : { status: 0, stdout: text };
    }
    writes += 1;
    text = input ?? '';
    return { status: 0, stdout: '' };
  };
  return { runner: { run }, lines: () => text.split('\n').slice(0, -1), writes: () => writes };
}

const idOf = (at: Box, name: string): string => listSchedules(AGENT, at.runner).find((job) => job.name === name)?.id ?? '';

function refusal(run: () => void): number {
  try {
    run();
  } catch (err) {
    return err instanceof ApiError ? err.status : -1;
  }
  return 0;
}

describe('deleting a scheduled job from the page', () => {
  test("only the agent's own cron jobs can be deleted, never a timer or Metro's memory routine", () => {
    const jobs = listSchedules(AGENT, box(TABLE).runner);
    expect(jobs.map((job) => `${job.name} ${String(job.removable)}`)).toEqual(['memory-daily false', 'wesh-new-drop true', 'priority-briefing true', 'memory-routine false']);
  });

  test('the job goes and every other line of the crontab stays as it was', () => {
    const at = box(TABLE);
    removeJob(idOf(at, 'wesh-new-drop'), AGENT, at.runner);
    expect(at.lines()).toEqual(TABLE.filter((line) => line !== DROP));
    expect(listSchedules(AGENT, at.runner).map((job) => job.name)).toEqual(['memory-daily', 'priority-briefing', 'memory-routine']);
  });

  test('a job written twice goes twice, and the last job leaves the rest of the crontab', () => {
    const at = box(['SHELL=/bin/bash', DROP, `  ${DROP}  `]);
    removeJob(idOf(at, 'wesh-new-drop'), AGENT, at.runner);
    expect(at.lines()).toEqual(['SHELL=/bin/bash']);
  });

  test('a timer, the memory routine and a job that is not there are refused, and nothing is written', () => {
    const at = box(TABLE);
    expect(refusal(() => { removeJob(idOf(at, 'memory-daily'), AGENT, at.runner); })).toBe(409);
    expect(refusal(() => { removeJob(idOf(at, 'memory-routine'), AGENT, at.runner); })).toBe(409);
    expect(refusal(() => { removeJob('cron-agent:0000000000000000', AGENT, at.runner); })).toBe(404);
    expect(refusal(() => { removeJob(idOf(at, 'wesh-new-drop'), null, at.runner); })).toBe(404);
    expect(at.writes()).toBe(0);
    expect(at.lines()).toEqual(TABLE);
  });

  test('a crontab that cannot be read is never written', () => {
    const at = box(TABLE, 2);
    const id = idOf(box(TABLE), 'wesh-new-drop');
    expect(() => { removeJob(id, AGENT, at.runner); }).toThrow('could not read the crontab of agent');
    expect(at.writes()).toBe(0);
    expect(at.lines()).toEqual(TABLE);
  });
});
