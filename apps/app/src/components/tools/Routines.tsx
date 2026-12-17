import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { setClaudeMemoryRoutine, type ClaudeSetup, type MemoryJob } from '@metro-labs/client/api/claude-box';
import type { Routine } from '@metro-labs/client/api/routines';
import { type ScheduledJob, type Schedules } from '@metro-labs/client/api/schedules';
import { whenLabel } from '@metro-labs/client/api/when';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { technicalLine } from '../../lib/agent-line.js';
import { useAgentName } from '../../lib/agent-hooks.js';
import { runFailed, scheduleOf } from '../../lib/metro-routines.js';
import { go } from '../../lib/nav.js';
import { queryError, refresh, useClaudeSetupQuery, useSchedulesQuery } from '../../lib/queries.js';
import { useRoutinesQuery } from '../../lib/routine-queries.js';
import { routineTitle, scheduleWords } from '../../lib/routine-words.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { timeOf } from '../../lib/when-words.js';

export const MEMORY_JOB = 'memory-routine';
const MEMORY_SCHEDULE = '0 0,12 * * *';
const SWITCH = { width: 44, height: 26 } as const;
const KEPT_FAILED = 'Could not read the routines made on metro.box.';
const PENDING = {
  memory: { title: 113, subtitle: 184 },
  routine: { title: 129, subtitle: 119, detail: 416, value: 51 },
} as const;

function lastRun(job: ScheduledJob): { value?: string; failed: boolean } {
  if (job.last === null) return { failed: false };
  const failed = job.lastResult !== null && job.lastResult !== 'success';
  return { value: failed ? `Failed ${whenLabel(job.last)}` : whenLabel(job.last), failed };
}

export function RoutineRow({ job, project, agentUser }: { job: ScheduledJob; project: string; agentUser: string }): ReactNode {
  const technical = useTechnicalDetails();
  const last = lastRun(job);
  const other = job.runsAs !== agentUser ? ` · runs as ${job.runsAs}` : '';
  const next = job.next === null ? null : `next ${timeOf(job.next, technical)}`;
  return (
    <Item
      title={routineTitle(job.name)}
      subtitle={`${scheduleWords(job.schedule)}${other}`}
      detail={technical ? technicalLine([job.schedule, next, job.command]) : undefined}
      value={last.value}
      valueTone={last.failed ? 'danger' : undefined}
      href={routeHash({ kind: 'scheduled-job', project, id: job.id })}
    />
  );
}

function keptLast(routine: Routine): { value?: string; failed: boolean } {
  const at = routine.last?.at ?? routine.lastAt;
  const failed = runFailed(routine.last);
  if (at === null) return { failed };
  const when = whenLabel(new Date(at).toISOString());
  return { value: failed ? `Failed ${when}` : when, failed };
}

function KeptRow({ routine }: { routine: Routine }): ReactNode {
  const last = keptLast(routine);
  return (
    <Item
      title={routine.title}
      subtitle={`${scheduleOf(routine.rule)}${routine.enabled ? '' : ' · Paused'}`}
      value={last.value}
      valueTone={last.failed ? 'danger' : undefined}
      href={routeHash({ kind: 'org-routine', id: routine.id })}
    />
  );
}

function AddRoutine({ agent }: { agent: string | undefined }): ReactNode {
  const palette = useKitPalette();
  const open = (): void => {
    go(agent === undefined ? { kind: 'org-routine-new' } : { kind: 'org-routine-new', agent });
  };
  return <Button size="sm" color="secondary" label="New routine" icon={<Icon name="plus" size={ICON_SIZE.sm} color={palette.link} />} onPress={open} />;
}

function memoryLine(job: MemoryJob | null, schedule: string): string {
  if (job?.state === 'own') return `${job.job === null ? 'The agent’s own job' : `Its own job ${job.job}`} keeps its memory, so this one does not run.`;
  if (job?.state === 'unavailable') return 'Starts once Metro runs as its own user on this server.';
  return scheduleWords(schedule);
}

function useMemorySwitch(): { busy: boolean; error: string | null; flip: (on: boolean) => void } {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flip = (on: boolean): void => {
    setBusy(true);
    setError(null);
    setClaudeMemoryRoutine(on)
      .then(() => Promise.all([refresh(client, 'claude-setup'), refresh(client, 'schedules')]))
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not change the memory routine.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, flip };
}

function MemoryRow({ on, job, routine, project }: { on: boolean; job: MemoryJob | null; routine: ScheduledJob | undefined; project: string }): ReactNode {
  const memory = useMemorySwitch();
  return (
    <Item
      title="Memory routine"
      subtitle={memory.error ?? memoryLine(job, routine?.schedule ?? MEMORY_SCHEDULE)}
      subtitleTone={memory.error === null ? 'secondary' : 'danger'}
      trailing={<CheckBox displayStyle="switch" value={on} disabled={memory.busy} name="Memory routine" onChange={memory.flip} />}
      chevron={routine !== undefined}
      onPress={routine === undefined ? undefined : () => { go({ kind: 'scheduled-job', project, id: routine.id }); }}
    />
  );
}

function RoutinesSkeleton(): ReactNode {
  const { memory, routine } = PENDING;
  return (
    <Skeleton>
      <ItemSkeleton title={memory.title} subtitle={memory.subtitle} trailing={<SkeletonBlock width={SWITCH.width} height={SWITCH.height} radius={SWITCH.height / 2} />} chevron />
      <ItemSkeleton title={routine.title} subtitle={routine.subtitle} detail={routine.detail} value={routine.value} chevron />
    </Skeleton>
  );
}

function NoRoutine(): ReactNode {
  const name = useAgentName();
  return <StateBlock icon="clock" title="No routine yet" text={`Try asking ${name}: “every morning at 8, send me a summary”.`} />;
}

function JobRows({ project, schedules, setup, alone }: { project: string; schedules: Schedules; setup: ClaudeSetup | undefined; alone: boolean }): ReactNode {
  const memoryOn = setup?.memoryRoutine ?? null;
  const routine = schedules.jobs.find((job) => job.name === MEMORY_JOB);
  const jobs = schedules.jobs.filter((job) => memoryOn === null || job !== routine);
  return (
    <>
      {memoryOn === null ? null : <MemoryRow on={memoryOn} job={setup?.memoryJob ?? null} routine={routine} project={project} />}
      {jobs.map((job) => <RoutineRow key={job.id} job={job} project={project} agentUser={schedules.agentUser ?? 'agent'} />)}
      {alone && jobs.length === 0 && memoryOn === null ? <NoRoutine /> : null}
    </>
  );
}

function Jobs({ project, kept }: { project: string; kept: Routine[] | null }): ReactNode {
  const schedules = useSchedulesQuery();
  const setup = useClaudeSetupQuery();
  if (kept === null) return <RoutinesSkeleton />;
  const rows = kept.map((routine) => <KeptRow key={routine.id} routine={routine} />);
  if (schedules.data === undefined && schedules.error !== null)
    return (
      <>
        {rows}
        <ErrorState title="Could not read the routines on the server" text={queryError(schedules.error, 'The agent did not answer.')} onRetry={schedules.refetch} />
      </>
    );
  if (schedules.data === undefined || (setup.data === undefined && setup.error === null)) return <RoutinesSkeleton />;
  return (
    <>
      {rows}
      <JobRows project={project} schedules={schedules.data} setup={setup.data} alone={kept.length === 0} />
    </>
  );
}

function useKept(agent: string | undefined): { kept: Routine[] | null; error: string | null } {
  const read = useRoutinesQuery();
  if (read.data === undefined) return read.error === null ? { kept: null, error: null } : { kept: [], error: KEPT_FAILED };
  return { kept: (read.data ?? []).filter((routine) => routine.agent === agent), error: null };
}

export function Routines({ project }: { project: string }): ReactNode {
  const name = useAgentName();
  const agent = currentServer()?.id;
  const { kept, error } = useKept(agent);
  return (
    <Group label="Routines" note={`Work ${name} does on its own at set times. Add one here, or ask in chat.`} action={<AddRoutine agent={agent} />} error={error}>
      <Jobs project={project} kept={kept} />
    </Group>
  );
}
